// Office service: polls the owner's chat channels, routes messages to agents (cards), runs them in a small worker pool
// (OFFICE_CONCURRENCY, default 1) from a durable queue (retries, leases, usage-limit pause, kill switch) with budget and prompt-injection guards,
// answers in a thread and keeps the ledger and "needs you" items.
// Only the owner commands the office. Chat content is never posted outside the allowed channels and threads.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.js';
import { parseJsonBlock } from '../agents/review.js';
import { runClaude, type RunEvent, type RunHandle, type RunSpec } from '../agents/claude-runner.js';
import { ALWAYS_DENIED } from '../agents/context.js';
import { agentBudgetReason, startOfLocalDay, startOfLocalMonth } from '../agents/limits.js';
import { deckRoute, makeAlert, type AlertHub } from '../notify/alert-hub.js';
import { discordChat, fromDiscord, titleOf, type ChatMessage, type ChatSource } from '../sources/chat.js';
import type { DiscordMessage } from '../sources/discord.js';
import type { DeckStore } from '../store/store.js';
import { effectiveBudget } from './budget.js';
import { debriefFileName, renderDebrief } from './debrief.js';
import { OfficeDiscord } from './discord-office.js';
import { nextAfter } from './cron.js';
import { eventMatches, hashId, renderPayload, type DeckEvent, type OfficeEvents } from './events.js';
import { DiscordGateway, type GatewayHandlers, type GatewayInteraction, type OfficeGateway } from './gateway.js';
import { buildDigest, dueDigestSlot } from './digest.js';
import { chunkForDiscord, filterOutput, officeOutputSchema, OfficeAnswer } from './output.js';
import { buildOfficePrompt, type QuotedMessage } from './prompt.js';
import { AuditRepo, LedgerRepo, NeedsRepo, StateRepo } from './repos.js';
import { loadRoster, type Roster } from './roster.js';
import { routeMessage } from './router.js';
import { detectInjection } from './sanitize.js';
import type { AgentCard, LedgerEntry, NeedsItem } from './types.js';
import { backoffMs, detectLimit, isTransient } from './retry.js';

type Mask = (s: string) => { text: string; total?: number };
type Log = Pick<FastifyBaseLogger, 'warn' | 'error'>;

export type OfficeReader = Pick<ChatSource, 'messagesSince'>;
export type OfficeWriter = Pick<OfficeDiscord, 'me' | 'getMessage' | 'react' | 'startThread' | 'send' | 'sendAsPersona' | 'reactionUsers' | 'allowThread' | 'openDm' | 'sendWithButtons' | 'respondInteraction'>;
export type OfficeRun = (spec: RunSpec, onEvent: (e: RunEvent) => void) => RunHandle;

export interface OfficeDeps {
  reader?: OfficeReader; writer?: OfficeWriter; run?: OfficeRun; now?: () => number;
  /** false: no polling timer (tests drive `tick()`). */
  poll?: boolean;
  /** Builds the gateway (tests inject a fake); default: the real Discord Gateway client. */
  gateway?: (handlers: GatewayHandlers) => OfficeGateway;
  /** Deck event bus: events matching a card's `gatilhos.eventos` start runs (off without it). */
  events?: OfficeEvents;
}

export type OfficeState = 'on' | 'off' | 'error';

export interface AgentView {
  id: string; name: string; role: string; level: AgentCard['level']; paused: boolean; channels: string[];
  runsToday: number; maxRunsDay: number; usdMonth: number; maxUsdMonth: number;
  /** Share of thumbs-up among judged answers (0..1); null while nothing was judged. */
  precision: number | null; judged: number;
  /** Share of runs that raised the andon cord (0..1); null without runs. */
  andonRate: number | null; lastRunAt?: string;
}

export interface QueueView {
  counts: Record<LedgerEntry['status'], number>;
  running: Array<{ agentId: string; title: string; startedAt?: string }>;
  pausedAll: boolean;
  /** Epoch ms until which a usage limit blocks new runs. */
  resumeAt?: number;
  concurrency: number;
}

export interface OfficeAgents { enabled: boolean; state: OfficeState; reason?: string; agents: AgentView[]; errors: Array<{ file?: string; error: string }> }

const DAY = 86_400_000;
const MAX_AGE_MS = DAY;           // older chat messages are never answered
const FEEDBACK_WINDOW_MS = 72 * 3_600_000;
const FEEDBACK_EVERY_MS = 60_000;
const LEASE_MS = 120_000;
const LEASE_RENEW_MS = 30_000;
const NO_LIMIT_WAIT_MS = 30 * 60_000; // usage limit without a reset time in the message
const THREAD_WINDOW_MS = 7 * DAY;          // owner messages in an office thread this young become follow-ups
const THREAD_POLL_MS = 72 * 3_600_000;     // polling fallback for threads answered recently
const THREAD_POLL_MAX = 20;
const GATEWAY_CATCHUP_SEC = 300;
const SEEN_DAYS = 30;                       // how long a handled event (kind+id) is remembered
const MAX_SLOTS_SCAN = 5000;
const NEEDS_BUTTON = /^needs:([0-9a-f]{24}):(done|dismissed)$/;
const EMOJI = { seen: '👀', ok: '✅', stop: '🛑', up: '👍', down: '👎' } as const;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 300);

export class OfficeService {
  private readonly ledgerRepo: LedgerRepo;
  private readonly audit: AuditRepo;
  private readonly needsRepo: NeedsRepo;
  private readonly stateRepo: StateRepo;
  private readonly run: OfficeRun;
  private readonly now: () => number;
  private reader: OfficeReader | undefined;
  private writer: OfficeWriter | undefined;
  private roster: Roster = { cards: [], errors: [] };
  private state: OfficeState = 'off';
  private reason: string | undefined = 'not started';
  private botUserId = '';
  private startedAt = 0;
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;
  private pumping: Promise<void> | undefined;
  private pumpAgain = false;
  /** Runs in flight by entry id (the pool). */
  private readonly workers = new Map<string, { agentId: string; areas: string[]; promise: Promise<void> }>();
  private lastFeedbackAt = 0;
  private lastPruneAt = 0;
  private readonly active = new Set<RunHandle>();
  private readonly poll: boolean;
  private stopping = false;
  private gateway: OfficeGateway | undefined;
  private readonly gatewayFactory: ((h: GatewayHandlers) => OfficeGateway) | undefined;
  private lastCatchUpAt = 0;
  private readonly bus: OfficeEvents | undefined;
  private unsubscribe: (() => void) | undefined;
  private dmChannelId: string | undefined;
  /** Messages from the gateway and from polling are handled one at a time (no duplicate ledger entries). */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly cfg: Config,
    private readonly store: DeckStore,
    private readonly mask: Mask,
    private readonly log: Log,
    private readonly hub: Pick<AlertHub, 'send'>,
    deps: OfficeDeps = {},
  ) {
    this.ledgerRepo = new LedgerRepo(store);
    this.audit = new AuditRepo(store);
    this.needsRepo = new NeedsRepo(store);
    this.stateRepo = new StateRepo(store);
    this.run = deps.run ?? ((spec, onEvent) => runClaude(spec, onEvent));
    this.now = deps.now ?? Date.now;
    this.reader = deps.reader;
    this.writer = deps.writer;
    this.poll = deps.poll ?? true;
    this.gatewayFactory = deps.gateway;
    this.bus = deps.events;
  }

  private get followUps(): boolean { return this.o.gateway; }
  private get dmApprovals(): boolean { return this.o.gateway && this.o.dmApprovals; }
  private get o() { return this.cfg.office; }
  private channelIds(): string[] { return [...new Set(this.o.channels.map(c => c.id))]; }

  /** Why the office cannot run, or undefined. */
  private offReason(): string | undefined {
    if (!this.o.enabled) return 'OFFICE_ENABLED is off';
    if (this.cfg.demo.on) return 'demo mode';
    if (!this.store.configured) return 'no storage configured';
    if (this.cfg.chatProvider !== 'discord') return 'the office needs CHAT_PROVIDER=discord';
    if (!this.reader && !this.writer && !this.cfg.discord.token) return 'DISCORD_BOT_TOKEN is not set';
    if (!this.o.ownerId) return 'OFFICE_OWNER_CHAT_USER_ID is not set';
    if (!this.o.channels.length) return 'OFFICE_CHANNELS is empty';
    return undefined;
  }

  async start(): Promise<void> {
    const off = this.offReason();
    if (off) { this.state = 'off'; this.reason = off; return; }
    try {
      await this.store.connect();
      const token = this.cfg.discord.token;
      this.writer ??= new OfficeDiscord(token!, new Set(this.channelIds()), fetch, this.o.ownerId);
      this.reader ??= discordChat(token!, this.cfg.discord.guildId);
      const rec = await this.ledgerRepo.recoverRunning(this.o.maxAttempts, new Date(this.now()));
      if (rec.requeued || rec.failed) await this.audit.append({ agentId: 'none', kind: 'recovered', actor: 'system', detail: `${rec.requeued} requeued, ${rec.failed} failed after a restart` });
      this.reloadRoster();
      this.botUserId = (await this.writer.me()).id;
      await this.stateRepo.set('bot', { id: this.botUserId });
      await this.allowKnownThreads();
    } catch (e) {
      this.state = 'error'; this.reason = errMsg(e);
      this.log.warn({ err: this.reason }, 'office could not start');
      return;
    }
    this.state = 'on'; this.reason = undefined;
    this.startedAt = this.now();
    this.stopping = false;
    if (this.o.gateway) this.startGateway();
    this.unsubscribe = this.bus?.on(e => this.onEvent(e));
    if (this.poll) this.timer = setInterval(() => void this.tick().catch(e => this.log.warn({ err: errMsg(e) }, 'office tick failed')), this.o.pollSec * 1000);
  }

  /** Cancels running children and waits until their entries are back in the queue (without using an attempt). */
  async stop(): Promise<void> {
    this.stopping = true;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    clearInterval(this.timer);
    await this.gateway?.stop().catch(() => undefined);
    for (const h of this.active) h.cancel();
    await this.idle();
  }

  private startGateway(): void {
    const handlers: GatewayHandlers = {
      onMessage: m => this.onGatewayMessage(m),
      onInteraction: i => void this.handleInteraction(i).catch(e => this.log.warn({ err: errMsg(e) }, 'office interaction failed')),
    };
    this.gateway = this.gatewayFactory
      ? this.gatewayFactory(handlers)
      : new DiscordGateway({ token: this.cfg.discord.token!, log: this.log, ...handlers });
    this.gateway.start();
  }

  /** Threads the office created stay writable after a restart. */
  private async allowKnownThreads(): Promise<void> {
    const since = this.now() - THREAD_WINDOW_MS;
    for (const e of await this.ledgerRepo.recent(500)) {
      if (e.origin.threadId && new Date(e.createdAt).getTime() >= since) this.writer!.allowThread(e.origin.threadId);
    }
  }

  private onGatewayMessage(dm: DiscordMessage): void {
    if (this.state !== 'on' || this.stopping) return;
    const m = fromDiscord(dm, `https://discord.com/channels/${this.cfg.discord.guildId ?? '@me'}/${dm.channel_id}/${dm.id}`);
    void (async () => {
      await this.handleMessage(m, await this.pausedSet());
      this.drain();
    })().catch(e => this.log.warn({ err: errMsg(e) }, 'office gateway message failed'));
  }

  private reloadRoster(): void {
    this.roster = loadRoster(this.o.agentsDir, process.env);
  }

  /** Resolves when the pool is quiet: nothing being picked and every worker finished (tests and shutdown). */
  async idle(): Promise<void> {
    for (;;) {
      if (this.pumping) await this.pumping;
      else if (this.workers.size) await Promise.allSettled([...this.workers.values()].map(w => w.promise));
      else return;
    }
  }

  // ---------- polling ----------

  async tick(): Promise<void> {
    if (this.state !== 'on' || this.ticking || this.stopping) return;
    this.ticking = true;
    try {
      this.reloadRoster();
      await this.runSchedules().catch(e => this.log.warn({ err: errMsg(e) }, 'office schedules failed'));
      if (this.catchUpDue()) {
        for (const ch of this.channelIds()) await this.pollChannel(ch).catch(e => this.log.warn({ err: errMsg(e) }, 'office poll failed'));
        if (this.followUps) await this.pollThreads().catch(e => this.log.warn({ err: errMsg(e) }, 'office thread poll failed'));
      }
      this.drain();
      await this.collectFeedback().catch(e => this.log.warn({ err: errMsg(e) }, 'office feedback failed'));
      await this.maybeDigest().catch(e => this.log.warn({ err: errMsg(e) }, 'office digest failed'));
      await this.maybePrune().catch(e => this.log.warn({ err: errMsg(e) }, 'office prune failed'));
    } finally {
      this.ticking = false;
    }
  }

  /** With a live gateway, polling is only a catch-up every max(OFFICE_POLL_SEC, 300) s; otherwise it runs every tick. */
  private catchUpDue(): boolean {
    if (!this.gateway?.ready) { this.lastCatchUpAt = this.now(); return true; }
    if (this.now() - this.lastCatchUpAt < Math.max(this.o.pollSec, GATEWAY_CATCHUP_SEC) * 1000) return false;
    this.lastCatchUpAt = this.now();
    return true;
  }

  /** Polling fallback for follow-ups: threads of entries answered in the last 72 h. */
  private async pollThreads(): Promise<void> {
    const now = this.now();
    const seen = new Map<string, number>();
    for (const e of await this.ledgerRepo.recent(200)) {
      const t = e.origin.threadId;
      const ended = e.endedAt ? new Date(e.endedAt).getTime() : 0;
      if (!t || !ended || now - ended > THREAD_POLL_MS || (e.status !== 'answered' && e.status !== 'andon')) continue;
      seen.set(t, Math.max(seen.get(t) ?? 0, ended));
      if (seen.size >= THREAD_POLL_MAX) break;
    }
    for (const [thread, since] of seen) await this.pollChannel(thread, since).catch(e => this.log.warn({ err: errMsg(e) }, 'office thread poll failed'));
  }

  private async pausedSet(): Promise<Set<string>> {
    const out = new Set<string>();
    for (const c of this.roster.cards) if ((await this.stateRepo.get<{ paused: boolean }>(`agent:${c.id}`))?.paused) out.add(c.id);
    return out;
  }

  private async pollChannel(channelId: string, fallbackSinceMs = this.startedAt): Promise<void> {
    const key = `cursor:${channelId}`;
    const cursor = await this.stateRepo.get<{ lastId?: string; lastMs?: number }>(key);
    const sinceMs = cursor?.lastMs ?? fallbackSinceMs;
    const msgs = await this.reader!.messagesSince(channelId, sinceMs, 100);
    const paused = await this.pausedSet();
    let last = cursor;
    for (const m of msgs) {
      if (cursor?.lastId && isOlderOrSame(m.id, cursor.lastId)) continue;
      const ms = Date.parse(m.at) || this.now();
      last = { lastId: m.id, lastMs: ms };
      if (this.now() - ms > MAX_AGE_MS) continue;
      await this.handleMessage(m, paused);
    }
    if (last && last !== cursor) await this.stateRepo.set(key, last);
  }

  private handleMessage(m: ChatMessage, paused: Set<string>): Promise<void> {
    const p = this.chain.then(() => this.handleMessageNow(m, paused));
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** Owner message in a thread the office created (last 7 days): a follow-up that resumes the same session. */
  private async followUp(m: ChatMessage, paused: Set<string>): Promise<void> {
    if (!this.followUps || m.isBot || m.authorId !== this.o.ownerId) return;
    const parent = await this.ledgerRepo.latestInThread(m.channelId, new Date(this.now() - THREAD_WINDOW_MS));
    if (!parent) return;
    const text = m.text.replace(new RegExp(`<@!?${this.botUserId.replace(/\W/g, '')}>`, 'g'), ' ').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const card = this.roster.cards.find(c => c.id === parent.agentId);
    if (!card || paused.has(card.id)) return;
    if (await this.ledgerRepo.byMessageId(m.id)) return;
    if (await this.claimedByBot(m)) return;
    const entry = await this.ledgerRepo.create({
      agentId: card.id, level: card.level,
      origin: { provider: 'discord', channelId: m.channelId, messageId: m.id, threadId: m.channelId, url: m.url },
      authorId: m.authorId, titleMasked: this.mask(titleOf(text)).text, requestMasked: this.mask(text).text,
      status: 'queued', model: card.budget.model, tools: [], denied: [], costUsd: 0, durationMs: 0, turns: 0, outputHash: '', replyIds: [], feedback: null,
      maskedCount: this.mask(text).total ?? 0, attempts: 0, priority: 1, parentId: parent._id, trigger: { kind: 'followup', ref: parent._id },
      ...(parent.sessionId ? { resumeSessionId: parent.sessionId } : {}), createdAt: new Date(this.now()),
    });
    await this.react(m, EMOJI.seen);
    await this.audit.append({ agentId: card.id, ledgerId: entry._id, kind: 'queued', actor: 'owner', detail: `follow-up: ${entry.titleMasked}` });
  }

  private async handleMessageNow(m: ChatMessage, paused: Set<string>): Promise<void> {
    if (!this.channelIds().includes(m.channelId)) { await this.followUp(m, paused); return; }
    if (await this.ownerCommand(m)) return;
    const decision = routeMessage(
      { authorId: m.authorId, isBot: m.isBot, channelId: m.channelId, text: m.text, mentions: m.mentions },
      { ownerId: this.o.ownerId, botUserId: this.botUserId, channels: this.o.channels, cards: this.roster.cards, paused },
    );
    if (decision.action === 'ignore') return;
    if (decision.action === 'ambiguous' || decision.action === 'unknown_agent') {
      await this.audit.append({ agentId: 'none', kind: decision.action, actor: 'system', detail: decision.action === 'ambiguous' ? `candidates: ${decision.candidates.join(', ')}` : 'unknown agent' });
      await this.react(m, EMOJI.stop);
      return;
    }
    if (await this.ledgerRepo.byMessageId(m.id)) return;
    if (await this.claimedByBot(m)) return; // another deck on the same bot already took it
    const quoted = await this.fetchQuote(m);
    const agentId = decision.agentId;
    const card = this.roster.cards.find(c => c.id === agentId)!;
    const text = decision.action === 'run' ? decision.text : m.text;
    const entry = await this.ledgerRepo.create({
      agentId, level: card.level,
      origin: { provider: 'discord', channelId: m.channelId, messageId: m.id, url: m.url },
      authorId: m.authorId, titleMasked: this.mask(titleOf(text)).text, requestMasked: this.mask(text).text,
      status: decision.action === 'paused' ? 'refused' : 'queued', refusal: decision.action === 'paused' ? 'paused' : undefined,
      model: card.budget.model, tools: [], denied: [], costUsd: 0, durationMs: 0, turns: 0, outputHash: '', replyIds: [], feedback: null,
      maskedCount: this.mask(text).total ?? 0, attempts: 0, priority: 0, trigger: { kind: 'chat' },
      ...(quoted ? { quoted: [quoted] } : {}), createdAt: new Date(this.now()),
    });
    if (decision.action === 'paused') {
      await this.audit.append({ agentId, ledgerId: entry._id, kind: 'refused_paused', actor: 'system', detail: 'agent is paused' });
      await this.react(m, EMOJI.stop);
      return;
    }
    await this.react(m, EMOJI.seen);
    await this.audit.append({ agentId, ledgerId: entry._id, kind: 'queued', actor: 'owner', detail: entry.titleMasked });
  }

  /** True when the bot already reacted 👀 (a second deck on the same bot got there first). Errors mean "not claimed". */
  private async claimedByBot(m: ChatMessage): Promise<boolean> {
    try {
      const msg = await this.writer!.getMessage(m.channelId, m.id);
      return !!msg.reactions?.some(r => r.me && r.emoji.name === EMOJI.seen);
    } catch {
      return false;
    }
  }

  /** `!office pause|resume|status` from the owner in an office channel. Returns true when the message was a command. */
  private async ownerCommand(m: ChatMessage): Promise<boolean> {
    if (m.isBot || m.authorId !== this.o.ownerId || !this.channelIds().includes(m.channelId)) return false;
    const cmd = /^!office (pause|resume|status)$/.exec(m.text.trim())?.[1];
    if (!cmd) return false;
    if (cmd !== 'status') await this.pauseAll(cmd === 'pause');
    const q = await this.queueInfo();
    const bits = [q.pausedAll ? 'paused' : 'running', `${q.queued} queued`, `${q.running} running`];
    if (q.resumeAt) bits.push(`usage limit until ${new Date(q.resumeAt + this.cfg.team.tzOffsetMin * 60_000).toISOString().slice(11, 16)}`);
    try { await this.writer!.send(m.channelId, `Office ${cmd === 'status' ? 'status' : cmd === 'pause' ? 'paused' : 'resumed'}: ${bits.join(', ')}.`); } catch (e) { this.log.warn({ err: errMsg(e) }, 'office command reply failed'); }
    return true;
  }

  private async fetchQuote(m: ChatMessage): Promise<QuotedMessage | undefined> {
    if (!m.replyTo) return undefined;
    try {
      const q = await this.writer!.getMessage(m.channelId, m.replyTo);
      return { author: q.author.username ?? q.author.id, text: this.mask(q.content).text };
    } catch {
      return undefined;
    }
  }

  private async react(m: { channelId: string; id: string }, emoji: string): Promise<void> {
    if (!m.id) return; // scheduled and event runs have no chat message to react to
    try { await this.writer!.react(m.channelId, m.id, emoji); } catch (e) { this.log.warn({ err: errMsg(e) }, 'office reaction failed'); }
  }

  // ---------- work that starts by itself: schedules and events ----------

  /** The channel an agent's scheduled or event answer goes to: its first configured channel role that exists. */
  private channelFor(card: AgentCard): string | undefined {
    for (const role of card.triggers.channels) {
      const c = this.o.channels.find(x => x.role === role);
      if (c) return c.id;
    }
    return undefined;
  }

  /** Queues one run started by the clock or by an event. Same ledger, budget, guards and pause switches as a chat run. */
  private async queueAuto(card: AgentCard, o: {
    kind: 'schedule' | 'event'; provider: 'schedule' | 'event' | 'webhook'; key: string; ref: string; request: string; payload?: string | undefined; payloadLabel?: string | undefined;
  }): Promise<boolean> {
    const channelId = this.channelFor(card);
    if (!channelId) {
      await this.audit.append({ agentId: card.id, kind: 'auto_no_channel', actor: 'system', detail: `${o.kind} ${o.ref}: no configured channel for this agent` });
      return false;
    }
    if (await this.ledgerRepo.byMessageId(o.key)) return false;
    if ((await this.stateRepo.get<{ paused: boolean }>(`agent:${card.id}`))?.paused) {
      await this.audit.append({ agentId: card.id, kind: 'auto_skipped_paused', actor: 'system', detail: `${o.kind} ${o.ref}: agent is paused` });
      return false;
    }
    const req = this.mask(o.request);
    const payload = o.payload === undefined ? undefined : this.mask(o.payload);
    const entry = await this.ledgerRepo.create({
      agentId: card.id, level: card.level,
      origin: { provider: o.provider, channelId, messageId: o.key, url: deckRoute('office') },
      authorId: o.provider, titleMasked: this.mask(titleOf(o.kind === 'event' ? `${o.payloadLabel ?? 'event'}: ${req.text}` : req.text)).text, requestMasked: req.text,
      status: 'queued', model: card.budget.model, tools: [], denied: [], costUsd: 0, durationMs: 0, turns: 0, outputHash: '', replyIds: [], feedback: null,
      maskedCount: (req.total ?? 0) + (payload?.total ?? 0), attempts: 0, priority: o.kind === 'event' ? 2 : 3, trigger: { kind: o.kind, ref: o.ref },
      ...(payload ? { quoted: [{ author: o.payloadLabel ?? 'event', text: payload.text }] } : {}), createdAt: new Date(this.now()),
    });
    await this.audit.append({ agentId: card.id, ledgerId: entry._id, kind: 'queued', actor: 'system', detail: `${o.kind}: ${o.ref}` });
    return true;
  }

  /**
   * Cron schedules of the cards, in the team time zone. The first time a schedule is seen it only records "now"
   * (nothing runs retroactively). After downtime at most ONE catch-up run is queued per schedule: the latest missed slot.
   */
  private async runSchedules(): Promise<void> {
    const now = this.now();
    const tz = this.cfg.team.tzOffsetMin;
    let queued = false;
    for (const card of this.roster.cards) {
      for (const [i, s] of card.triggers.schedules.entries()) {
        const key = `cron:${card.id}:${i}`;
        const st = await this.stateRepo.get<{ cron: string; at: number }>(key);
        if (!st || st.cron !== s.cron) { await this.stateRepo.set(key, { cron: s.cron, at: now }); continue; }
        let latest: number | undefined;
        let missed = 0;
        for (let slot = nextAfter(s.cron, st.at, tz); slot !== undefined && slot <= now && missed < MAX_SLOTS_SCAN; slot = nextAfter(s.cron, slot, tz)) { latest = slot; missed++; }
        if (latest === undefined) continue;
        const ref = `${card.id}:${i}`;
        const waiting = (await this.ledgerRepo.recent(50, card.id)).some(e => e.status === 'queued' && e.trigger?.kind === 'schedule' && e.trigger.ref === ref);
        if (waiting) {
          await this.audit.append({ agentId: card.id, kind: 'schedule_coalesced', actor: 'system', detail: `${ref}: previous run still queued` });
        } else {
          if (missed > 1) await this.audit.append({ agentId: card.id, kind: 'schedule_catchup', actor: 'system', detail: `${ref}: ${missed - 1} earlier slot(s) skipped, one catch-up run` });
          queued = (await this.queueAuto(card, { kind: 'schedule', provider: 'schedule', key: `schedule:${ref}:${latest}`, ref, request: s.request })) || queued;
        }
        await this.stateRepo.set(key, { cron: s.cron, at: missed >= MAX_SLOTS_SCAN ? now : latest });
      }
    }
    if (queued) this.drain();
  }

  /** Deck or webhook event: starts a run for every card trigger that subscribed to it (once per kind+id). */
  private onEvent(e: DeckEvent): Promise<void> {
    if (this.state !== 'on' || this.stopping || this.now() - e.at > MAX_AGE_MS) return Promise.resolve();
    const p = this.chain.then(() => this.handleEvent(e));
    this.chain = p.catch(() => undefined);
    return p.catch(err => this.log.warn({ err: errMsg(err) }, 'office event failed'));
  }

  private async handleEvent(e: DeckEvent): Promise<void> {
    const matches = this.roster.cards.flatMap(card => card.triggers.events.map((t, i) => ({ card, t, i })).filter(x => eventMatches(x.t.event, e.kind)));
    if (!matches.length) return;
    const hash = hashId(`${e.kind}\n${e.id}`);
    if (await this.stateRepo.wasSeen(hash)) return;
    const text = renderPayload(e.kind, e.id, e.payload);
    let queued = false;
    for (const { card, t, i } of matches) {
      queued = (await this.queueAuto(card, {
        kind: 'event', provider: e.kind.startsWith('webhook:') ? 'webhook' : 'event', key: `event:${card.id}:${i}:${hash}`, ref: `${e.kind}:${hash}`,
        request: t.request, payload: text, payloadLabel: e.kind,
      })) || queued;
    }
    await this.stateRepo.markSeen(hash, new Date(this.now()));
    if (queued) this.drain();
  }

  // ---------- running ----------

  /** Why nothing may run now: the kill switch or a usage-limit window. */
  private async gate(): Promise<'paused' | 'limit' | undefined> {
    if ((await this.stateRepo.get<{ paused: boolean }>('office:pausedAll'))?.paused) return 'paused';
    const lim = await this.stateRepo.get<{ at: number }>('office:resumeAt');
    if (lim && lim.at > this.now()) return 'limit';
    return undefined;
  }

  /** Starts the pool: fills free worker slots (serialized; a pump requested meanwhile runs once more). */
  private drain(): void {
    if (this.pumping) { this.pumpAgain = true; return; }
    this.pumping = (async () => {
      do {
        this.pumpAgain = false;
        await this.fill().catch(e => this.log.error({ err: errMsg(e) }, 'office pool failed'));
      } while (this.pumpAgain && !this.stopping);
    })().finally(() => { this.pumping = undefined; });
  }

  /**
   * One entry may start when its agent has no run in flight and no running agent shares one of its areas.
   * Walks the queue in priority/age order, so a blocked entry never holds back the ones behind it.
   */
  private canStart(card: AgentCard | undefined): boolean {
    if (!card) return true; // not in the roster: it fails right away, nothing to lock
    for (const w of this.workers.values()) {
      if (w.agentId === card.id) return false;
      if (w.areas.some(a => card.areas.includes(a))) return false;
    }
    return true;
  }

  private async fill(): Promise<void> {
    while (!this.stopping && this.workers.size < this.o.concurrency && !(await this.gate())) {
      let started = false;
      for (const entry of await this.ledgerRepo.queued(this.now())) {
        const card = this.roster.cards.find(c => c.id === entry.agentId);
        if (!this.canStart(card)) continue;
        // Serialized here, before the claim: budget caps count the runs already in flight, and a refusal never needs a worker.
        const ready = await this.preflight(entry, card).catch(async e => {
          this.log.error({ err: errMsg(e) }, 'office run crashed');
          await this.ledgerRepo.update(entry._id, { status: 'failed', error: errMsg(e), endedAt: new Date(this.now()) }, ['leaseUntil']).catch(() => undefined);
          return undefined;
        });
        if (!ready) { started = true; break; } // handled (refused or failed): look at the queue again
        const nowMs = this.now();
        const claimed = await this.ledgerRepo.claim(entry._id, new Date(nowMs), new Date(nowMs + LEASE_MS));
        if (!claimed) { started = true; break; } // somebody else took it
        this.startWorker(claimed, ready.card, ready.resumeSessionId);
        started = true;
        break;
      }
      if (!started) break;
    }
  }

  private startWorker(entry: LedgerEntry, card: AgentCard, resumeSessionId: string | undefined): void {
    const msg = { channelId: entry.origin.channelId, id: entry.origin.provider === 'discord' ? entry.origin.messageId : '' };
    const promise: Promise<void> = this.runClaimed(entry, card, msg, resumeSessionId)
      .catch(async e => {
        this.log.error({ err: errMsg(e) }, 'office run crashed');
        await this.ledgerRepo.update(entry._id, { status: 'failed', error: errMsg(e), endedAt: new Date(this.now()) }, ['leaseUntil']).catch(() => undefined);
      })
      .finally(() => { this.workers.delete(entry._id); this.drain(); });
    this.workers.set(entry._id, { agentId: card.id, areas: card.areas, promise });
  }

  /**
   * Checks before a run: budget, prompt injection and the session of a follow-up. Returns what the run needs,
   * or undefined when the entry was already settled (refused or failed).
   */
  private async preflight(entry: LedgerEntry, card: AgentCard | undefined): Promise<{ card: AgentCard; resumeSessionId: string | undefined } | undefined> {
    const msg = { channelId: entry.origin.channelId, id: entry.origin.provider === 'discord' ? entry.origin.messageId : '' };
    if (!card) {
      await this.ledgerRepo.update(entry._id, { status: 'failed', error: 'agent not in the roster', endedAt: new Date(this.now()) });
      return undefined;
    }

    // 1. budget
    const b = effectiveBudget(card, this.o);
    const nowMs = this.now();
    const today = await this.ledgerRepo.statsSince(card.id, startOfLocalDay(nowMs, this.cfg.team.tzOffsetMin));
    const month = await this.ledgerRepo.statsSince(card.id, startOfLocalMonth(nowMs, this.cfg.team.tzOffsetMin));
    const over = agentBudgetReason({ agentId: card.id, runsToday: today.runs, maxRunsDay: b.maxRunsDay, usdMonth: month.costUsd, maxUsdMonth: b.maxUsdMonth });
    if (over) {
      await this.refuse(entry, msg, 'budget', 'budget', over);
      return undefined;
    }
    if (this.o.maxRunsDay !== undefined) {
      const all = await this.ledgerRepo.runsSince(startOfLocalDay(nowMs, this.cfg.team.tzOffsetMin));
      if (all >= this.o.maxRunsDay) {
        await this.refuse(entry, msg, 'budget', 'budget', `office daily limit reached (${all}/${this.o.maxRunsDay} runs)`);
        return undefined;
      }
    }

    // 2. prompt injection (owner text and quoted messages): never reaches the model
    const quoted = entry.quoted ?? [];
    const flagged = detectInjection([entry.requestMasked, ...quoted.map(q => q.text)].join('\n'));
    if (flagged.flagged) {
      await this.refuse(entry, msg, 'injection', 'andon', `possible prompt injection (${flagged.rules.join(', ')})`);
      return undefined;
    }

    // 3. follow-up: the parent's session (known only after the parent ran)
    let resumeSessionId = entry.resumeSessionId;
    if (entry.trigger?.kind === 'followup' && !resumeSessionId) {
      resumeSessionId = entry.parentId ? (await this.ledgerRepo.get(entry.parentId))?.sessionId : undefined;
      if (!resumeSessionId) {
        await this.fail(entry, msg, 'the session of the original answer is not available');
        return undefined;
      }
      await this.ledgerRepo.update(entry._id, { resumeSessionId });
    }
    return { card, resumeSessionId };
  }

  /** Runs an entry already claimed (status running, lease set); the lease is renewed while it runs. */
  private async runClaimed(entry: LedgerEntry, card: AgentCard, msg: { channelId: string; id: string }, resumeSessionId: string | undefined): Promise<void> {
    if (this.stopping) { // claimed just as the server was stopping: nothing started, give it back
      await this.requeue(entry, { delayMs: 0, countAttempt: false, why: 'stopped with the server' });
      return;
    }
    const spec = this.buildSpec(card, { ...entry, ...(resumeSessionId ? { resumeSessionId } : {}) }, entry.quoted ?? []);
    if ('error' in spec) {
      await this.fail(entry, msg, spec.error);
      return;
    }
    const lease = setInterval(() => {
      void this.ledgerRepo.update(entry._id, { leaseUntil: new Date(this.now() + LEASE_MS) }).catch(() => undefined);
    }, LEASE_RENEW_MS);
    try {
      await this.execute(entry, card, msg, spec);
    } finally {
      clearInterval(lease);
    }
  }

  private async execute(entry: LedgerEntry, card: AgentCard, msg: { channelId: string; id: string }, spec: RunSpec): Promise<void> {
    const used = new Set<string>();
    const denied = new Set<string>();
    const handle = this.run(spec, e => {
      if (e.type === 'tool') used.add(e.name);
      if (e.type === 'denied') denied.add(e.name);
    });
    this.active.add(handle);
    if (this.stopping) handle.cancel(); // stop() already went through the running children
    const result = await handle.promise.finally(() => this.active.delete(handle));
    const meta = {
      tools: [...used], denied: [...denied], costUsd: result.usage?.costUsd ?? 0, durationMs: result.usage?.durationMs ?? 0,
      turns: result.usage?.turns ?? 0,
    };
    if (result.sessionId) await this.ledgerRepo.update(entry._id, { sessionId: result.sessionId });
    if (!result.ok) {
      await this.ledgerRepo.update(entry._id, meta);
      // Shutdown: the run was cut short on purpose, so it goes back to the queue and keeps its attempts.
      if (this.stopping && result.cancelled) {
        await this.requeue(entry, { delayMs: 0, countAttempt: false, why: 'stopped with the server' });
        return;
      }
      const limit = detectLimit(result.error, result.resultText, this.now(), NO_LIMIT_WAIT_MS);
      if (limit) {
        await this.hitLimit(entry, limit.resumeAt);
        return;
      }
      if (isTransient(result, entry.attempts) && entry.attempts + 1 < this.o.maxAttempts) {
        await this.requeue(entry, { delayMs: backoffMs(entry.attempts), countAttempt: true, why: result.error ?? 'transient failure' });
        return;
      }
      await this.fail(entry, msg, result.error ?? 'run failed');
      return;
    }
    const parsed = parseJsonBlock(result.resultText, OfficeAnswer);
    if (!parsed.ok) {
      await this.ledgerRepo.update(entry._id, meta);
      await this.fail(entry, msg, parsed.error);
      return;
    }
    await this.answer(entry, card, msg, parsed.value, meta);
  }

  /** Back to the queue, optionally waiting `delayMs` (retry backoff). */
  private async requeue(entry: LedgerEntry, o: { delayMs: number; countAttempt: boolean; why: string }): Promise<void> {
    const attempts = entry.attempts + (o.countAttempt ? 1 : 0);
    await this.ledgerRepo.update(
      entry._id,
      { status: 'queued', attempts, ...(o.delayMs ? { notBefore: new Date(this.now() + o.delayMs) } : {}), ...(o.countAttempt ? { error: this.mask(o.why).text.slice(0, 300) } : {}) },
      ['startedAt', 'leaseUntil', ...(o.delayMs ? [] : ['notBefore' as const])],
    );
    await this.audit.append({ agentId: entry.agentId, ledgerId: entry._id, kind: 'requeued', actor: 'system', detail: this.mask(o.why).text });
  }

  /** Usage or rate limit: nothing runs until `resumeAt`; the entry waits without using an attempt; the owner is told once per window. */
  private async hitLimit(entry: LedgerEntry, resumeAt: number): Promise<void> {
    const prev = await this.stateRepo.get<{ at: number }>('office:resumeAt');
    const sameWindow = !!prev && prev.at > this.now();
    await this.stateRepo.set('office:resumeAt', { at: Math.max(resumeAt, prev?.at ?? 0) });
    await this.ledgerRepo.update(entry._id, { status: 'queued', notBefore: new Date(resumeAt) }, ['startedAt', 'leaseUntil']);
    await this.audit.append({ agentId: entry.agentId, ledgerId: entry._id, kind: 'limit', actor: 'system', detail: 'usage or rate limit reached; queue paused' });
    if (sameWindow) return;
    await this.addNeed({
      kind: 'limit', agentId: entry.agentId, ledgerId: entry._id, title: 'Usage limit reached',
      detail: `The office pauses until ${new Date(resumeAt).toISOString()} and then continues the queue.`, link: entry.origin.url,
    });
  }

  private buildSpec(card: AgentCard, entry: LedgerEntry, quoted: QuotedMessage[]): RunSpec | { error: string } {
    const auto = entry.trigger?.kind === 'schedule' || entry.trigger?.kind === 'event' ? entry.trigger.kind : undefined;
    const { prompt, appendSystemPrompt } = buildOfficePrompt({
      card, ownerText: entry.requestMasked, lang: this.cfg.contentLang, trigger: auto,
      quoted: auto === 'event' ? quoted.map(q => ({ ...q, source: 'deck-event' })) : quoted,
    });
    const servers = Object.keys(card.tools.mcp);
    let mcpConfig: Record<string, unknown> | undefined;
    if (servers.length) {
      try {
        const file = JSON.parse(fs.readFileSync(this.o.mcpConfigFile, 'utf8')) as { mcpServers?: Record<string, unknown> };
        mcpConfig = Object.fromEntries(Object.entries(file.mcpServers ?? {}).filter(([k]) => servers.includes(k)));
      } catch {
        return { error: 'MCP config is missing or invalid (OFFICE_MCP_CONFIG)' };
      }
    }
    const allowedTools = [...card.tools.builtin];
    const disallowedTools = [...ALWAYS_DENIED];
    for (const [srv, t] of Object.entries(card.tools.mcp)) {
      for (const a of t.allow) allowedTools.push(`mcp__${srv}__${a}`);
      for (const d of t.deny) disallowedTools.push(`mcp__${srv}__${d}`);
    }
    return {
      prompt, appendSystemPrompt, cwd: path.join(os.homedir(), '.agent-board', 'office', card.id), model: card.budget.model,
      tools: card.tools.builtin, allowedTools, disallowedTools, mcpConfig, jsonSchema: officeOutputSchema,
      timeoutMs: card.budget.timeoutMin * 60_000, envAllowlist: card.credentials, keepApiKey: this.o.engine === 'api',
      // With follow-ups on, every office session is kept so the owner can continue it in the thread.
      ...(this.followUps || entry.resumeSessionId ? { persistSession: true } : {}),
      ...(entry.resumeSessionId ? { resumeSessionId: entry.resumeSessionId } : {}),
    };
  }

  private async refuse(entry: LedgerEntry, msg: { channelId: string; id: string }, refusal: 'budget' | 'injection', kind: NeedsItem['kind'], detail: string): Promise<void> {
    await this.ledgerRepo.update(entry._id, { status: 'refused', refusal, andonReason: detail.slice(0, 300), endedAt: new Date(this.now()) });
    await this.react(msg, EMOJI.stop);
    await this.audit.append({ agentId: entry.agentId, ledgerId: entry._id, kind: `refused_${refusal}`, actor: 'system', detail });
    await this.addNeed({ kind, agentId: entry.agentId, ledgerId: entry._id, title: entry.titleMasked, detail: this.mask(detail).text, link: entry.origin.url });
  }

  private async fail(entry: LedgerEntry, msg: { channelId: string; id: string }, error: string): Promise<void> {
    const masked = this.mask(error).text.slice(0, 300);
    await this.ledgerRepo.update(entry._id, { status: 'failed', error: masked, endedAt: new Date(this.now()) }, ['leaseUntil']);
    await this.react(msg, EMOJI.stop);
    await this.audit.append({ agentId: entry.agentId, ledgerId: entry._id, kind: 'failed', actor: 'agent', detail: masked });
  }

  private personaWebhook(card: AgentCard, channelId: string): string | undefined {
    const roles = new Set([...card.triggers.channels, ...this.o.channels.filter(c => c.id === channelId).map(c => c.role)]);
    return this.o.personaWebhooks.find(w => roles.has(w.role))?.url;
  }

  private async answer(
    entry: LedgerEntry, card: AgentCard, msg: { channelId: string; id: string }, ans: OfficeAnswer,
    meta: { tools: string[]; denied: string[]; costUsd: number; durationMs: number; turns: number },
  ): Promise<void> {
    const raw = ans.sources?.length ? `${ans.answer}\n\n${ans.sources.map(s => `- ${s}`).join('\n')}` : ans.answer;
    const text = filterOutput(raw, { allowedLinks: card.data.allowedLinks, mask: this.mask });
    const andon = ans.andon.raised;
    const reason = andon ? this.mask(ans.andon.reason ?? 'the agent raised the andon cord').text.slice(0, 300) : undefined;
    const replyIds: string[] = [];
    let threadId: string | undefined;
    try {
      if (entry.trigger?.kind === 'followup' && entry.origin.threadId) {
        threadId = entry.origin.threadId;
      } else if (entry.trigger?.kind === 'schedule' || entry.trigger?.kind === 'event') {
        // Nothing to answer under: a new message in the agent's channel, and the answer goes into its thread (follow-ups continue there).
        const head = await this.writer!.send(msg.channelId, `**${card.name}** (${entry.trigger.kind}): ${entry.titleMasked || card.role}`.slice(0, 300));
        threadId = await this.writer!.startThread(msg.channelId, head.id, entry.titleMasked || card.name);
      } else {
        threadId = await this.writer!.startThread(msg.channelId, msg.id, entry.titleMasked || card.name);
      }
      const webhook = this.personaWebhook(card, msg.channelId);
      for (const chunk of chunkForDiscord(text || '(empty answer)')) {
        const sent = webhook
          ? await this.writer!.sendAsPersona(webhook, threadId, { content: chunk, username: card.name, ...(card.persona.avatar ? { avatarUrl: card.persona.avatar } : {}) })
          : await this.writer!.send(threadId, chunk);
        replyIds.push(sent.id);
      }
    } catch (e) {
      await this.ledgerRepo.update(entry._id, meta);
      await this.fail(entry, msg, `could not answer in chat: ${errMsg(e)}`);
      return;
    }
    await this.ledgerRepo.update(entry._id, {
      ...meta, status: andon ? 'andon' : 'answered', andonReason: reason, replyIds, outputHash: createHash('sha256').update(text).digest('hex'),
      origin: { ...entry.origin, threadId }, endedAt: new Date(this.now()),
    }, ['leaseUntil']);
    await this.react(msg, andon ? EMOJI.stop : EMOJI.ok);
    await this.audit.append({ agentId: card.id, ledgerId: entry._id, kind: andon ? 'andon' : 'answered', actor: 'agent', detail: reason ?? entry.titleMasked });
    if (andon) {
      await this.addNeed({ kind: 'andon', agentId: card.id, ledgerId: entry._id, title: entry.titleMasked, detail: reason ?? '', link: entry.origin.url });
      await this.hub.send(makeAlert({
        kind: 'office_andon', title: `Office: ${card.name} raised the andon cord`, body: reason ?? entry.titleMasked,
        tag: `office:andon:${entry._id}`, url: deckRoute('office'),
      })).catch(() => undefined);
    }
    if (ans.debrief && this.o.debriefInbox) {
      try {
        fs.mkdirSync(this.o.debriefInbox, { recursive: true });
        const file = path.join(this.o.debriefInbox, debriefFileName(new Date(this.now()), card.id, entry._id));
        fs.writeFileSync(file, renderDebrief({ ...entry, status: andon ? 'andon' : 'answered' }, ans.debrief, this.mask), 'utf8');
      } catch (e) {
        this.log.warn({ err: errMsg(e) }, 'office debrief not written');
      }
    }
  }

  // ---------- feedback, digest, housekeeping ----------

  private async collectFeedback(): Promise<void> {
    const now = this.now();
    if (now - this.lastFeedbackAt < FEEDBACK_EVERY_MS) return;
    this.lastFeedbackAt = now;
    const owner = this.o.ownerId;
    if (!owner) return;
    const recent = await this.ledgerRepo.recent(200);
    for (const e of recent) {
      if (e.feedback !== null || !e.origin.threadId || !e.replyIds.length || !e.endedAt) continue;
      if (e.status !== 'answered' && e.status !== 'andon') continue;
      if (now - new Date(e.endedAt).getTime() > FEEDBACK_WINDOW_MS) continue;
      const thread = e.origin.threadId;
      const target = e.replyIds[0]!;
      const up = (await this.writer!.reactionUsers(thread, target, EMOJI.up)).includes(owner);
      const down = up ? false : (await this.writer!.reactionUsers(thread, target, EMOJI.down)).includes(owner);
      if (!up && !down) continue;
      await this.ledgerRepo.update(e._id, { feedback: up ? 'up' : 'down' });
      await this.audit.append({ agentId: e.agentId, ledgerId: e._id, kind: 'feedback', actor: 'owner', detail: up ? 'up' : 'down' });
    }
  }

  private async maybeDigest(): Promise<void> {
    const last = await this.stateRepo.get<string>('digest:last');
    const slot = dueDigestSlot(this.now(), this.cfg.team.tzOffsetMin, this.o.digestTimes, last);
    if (!slot) return;
    await this.stateRepo.set('digest:last', slot);
    const open = await this.needsRepo.list('open');
    const since = startOfLocalDay(this.now(), this.cfg.team.tzOffsetMin);
    const stats = await Promise.all(this.roster.cards.map(async c => ({ agentId: c.id, ...(await this.ledgerRepo.statsSince(c.id, since)) })));
    const digest = buildDigest(open.map(i => ({ kind: i.kind, agentId: i.agentId, title: i.title, detail: i.detail })), stats, this.cfg.contentLang);
    if (!digest) return;
    await this.hub.send(makeAlert({ kind: 'office_digest', title: digest.title, body: digest.body, tag: `office:digest:${slot}`, url: deckRoute('office') })).catch(() => undefined);
  }

  private async maybePrune(): Promise<void> {
    const now = this.now();
    if (now - this.lastPruneAt < DAY) return;
    this.lastPruneAt = now;
    await this.ledgerRepo.prune(this.o.ledgerDays, now);
    await this.audit.prune(this.o.auditDays, now);
    await this.stateRepo.pruneSeen(SEEN_DAYS, now);
  }

  // ---------- API ----------

  status(): { enabled: boolean; state: OfficeState; reason?: string; agents: number; errors: number; botUserId?: string } {
    return {
      enabled: this.o.enabled, state: this.state, ...(this.reason ? { reason: this.reason } : {}),
      agents: this.roster.cards.length, errors: this.roster.errors.length, ...(this.botUserId ? { botUserId: this.botUserId } : {}),
    };
  }

  async agents(): Promise<OfficeAgents> {
    const base = { enabled: this.o.enabled, state: this.state, ...(this.reason ? { reason: this.reason } : {}) };
    if (this.state !== 'on') return { ...base, agents: [], errors: [] };
    const now = this.now();
    const day = startOfLocalDay(now, this.cfg.team.tzOffsetMin);
    const month = startOfLocalMonth(now, this.cfg.team.tzOffsetMin);
    const window = new Date(now - this.o.ledgerDays * DAY);
    const paused = await this.pausedSet();
    const agents: AgentView[] = [];
    for (const c of this.roster.cards) {
      const b = effectiveBudget(c, this.o);
      const [d, m, w, last] = await Promise.all([
        this.ledgerRepo.statsSince(c.id, day), this.ledgerRepo.statsSince(c.id, month), this.ledgerRepo.statsSince(c.id, window), this.ledgerRepo.recent(1, c.id),
      ]);
      const judged = w.up + w.down;
      agents.push({
        id: c.id, name: c.name, role: c.role, level: c.level, paused: paused.has(c.id), channels: c.triggers.channels,
        runsToday: d.runs, maxRunsDay: b.maxRunsDay, usdMonth: m.costUsd, maxUsdMonth: b.maxUsdMonth,
        precision: judged ? w.up / judged : null, judged, andonRate: w.runs ? w.andons / w.runs : null,
        ...(last[0] ? { lastRunAt: new Date(last[0].createdAt).toISOString() } : {}),
      });
    }
    return { ...base, agents, errors: this.roster.errors.map(e => ({ file: e.file, error: e.error })) };
  }

  /** false when the agent is not in the roster. */
  async pause(id: string, paused: boolean): Promise<boolean> {
    if (!this.roster.cards.some(c => c.id === id)) return false;
    await this.stateRepo.set(`agent:${id}`, { paused });
    await this.audit.append({ agentId: id, kind: paused ? 'paused' : 'resumed', actor: 'owner', detail: paused ? 'paused from the deck' : 'resumed from the deck' });
    return true;
  }

  /** Kill switch: still ingests and queues, runs nothing while paused. */
  async pauseAll(paused: boolean): Promise<void> {
    await this.stateRepo.set('office:pausedAll', { paused });
    await this.audit.append({ agentId: 'none', kind: paused ? 'paused_all' : 'resumed_all', actor: 'owner', detail: paused ? 'office paused' : 'office resumed' });
  }

  async queueInfo(): Promise<{ queued: number; running: number; pausedAll: boolean; resumeAt?: number }> {
    const lim = await this.stateRepo.get<{ at: number }>('office:resumeAt');
    return {
      queued: await this.ledgerRepo.countByStatus('queued'), running: await this.ledgerRepo.countByStatus('running'),
      pausedAll: !!(await this.stateRepo.get<{ paused: boolean }>('office:pausedAll'))?.paused,
      ...(lim && lim.at > this.now() ? { resumeAt: lim.at } : {}),
    };
  }

  /** The queue strip: counts by status, what is running now, the kill switch and the usage-limit window. */
  async queue(): Promise<QueueView> {
    const empty = { queued: 0, running: 0, answered: 0, andon: 0, failed: 0, refused: 0 };
    if (this.state !== 'on') return { counts: empty, running: [], pausedAll: false, concurrency: this.o.concurrency };
    const lim = await this.stateRepo.get<{ at: number }>('office:resumeAt');
    const running = await this.ledgerRepo.running();
    return {
      counts: await this.ledgerRepo.countsByStatus(),
      running: running.map(e => ({ agentId: e.agentId, title: e.titleMasked, ...(e.startedAt ? { startedAt: new Date(e.startedAt).toISOString() } : {}) })),
      pausedAll: !!(await this.stateRepo.get<{ paused: boolean }>('office:pausedAll'))?.paused,
      ...(lim && lim.at > this.now() ? { resumeAt: lim.at } : {}),
      concurrency: this.o.concurrency,
    };
  }

  /** Creates a Needs-you item and, with DM approvals on, sends it to the owner with Done/Dismiss buttons. */
  private async addNeed(item: Parameters<NeedsRepo['create']>[0]): Promise<NeedsItem> {
    const n = await this.needsRepo.create(item);
    if (this.dmApprovals && this.state === 'on') await this.dmNeed(n).catch(e => this.log.warn({ err: errMsg(e) }, 'office DM approval failed'));
    return n;
  }

  private async dmChannel(): Promise<string> {
    this.dmChannelId ??= await this.writer!.openDm(this.o.ownerId!);
    return this.dmChannelId;
  }

  private async dmNeed(n: NeedsItem): Promise<void> {
    const body = this.mask(`${n.title}\n${n.detail}`).text.slice(0, 1700);
    await this.writer!.sendWithButtons(await this.dmChannel(), `Needs you (${n.kind}, ${n.agentId}):\n${body}`, [
      { customId: `needs:${n._id}:done`, label: 'Done', style: 3 },
      { customId: `needs:${n._id}:dismissed`, label: 'Dismiss', style: 2 },
    ]);
  }

  /** Button press on a Needs-you DM. Only the owner may resolve; anyone else gets an ephemeral refusal. */
  private async handleInteraction(i: GatewayInteraction): Promise<void> {
    if (!this.dmApprovals || this.state !== 'on' || i.type !== 3) return;
    const m = NEEDS_BUTTON.exec(i.data?.custom_id ?? '');
    if (!m) return;
    const userId = i.user?.id ?? i.member?.user.id;
    if (!userId || userId !== this.o.ownerId) {
      await this.writer!.respondInteraction(i.id, i.token, { type: 4, content: 'You are not allowed to do this.', ephemeral: true });
      return;
    }
    const resolution = m[2] as 'done' | 'dismissed';
    const item = await this.resolve(m[1]!, resolution);
    await this.writer!.respondInteraction(i.id, i.token, {
      type: 7, clearButtons: true,
      content: item ? `${this.mask(item.title).text.slice(0, 200)}\nMarked as ${resolution}.` : 'Already resolved.',
    });
  }

  needs(status: 'open' | 'resolved'): Promise<NeedsItem[]> { return this.needsRepo.list(status); }

  async resolve(id: string, resolution: 'done' | 'dismissed'): Promise<NeedsItem | null> {
    const item = await this.needsRepo.resolve(id, resolution);
    if (item) await this.audit.append({ agentId: item.agentId, ledgerId: item.ledgerId, kind: `needs_${resolution}`, actor: 'owner', detail: item.title });
    return item;
  }

  ledger(limit: number, agentId?: string): Promise<LedgerEntry[]> { return this.ledgerRepo.recent(limit, agentId); }
}

/** Snowflake-aware comparison (Discord ids); falls back to string comparison. */
function isOlderOrSame(id: string, than: string): boolean {
  try { return BigInt(id) <= BigInt(than); } catch { return id <= than; }
}
