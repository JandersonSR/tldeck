// Office service: polls the owner's chat channels, routes messages to agents (cards), runs them one at a time
// with budget and prompt-injection guards, answers in a thread and keeps the ledger and "needs you" items.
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
import { discordChat, titleOf, type ChatMessage, type ChatSource } from '../sources/chat.js';
import type { DeckStore } from '../store/store.js';
import { effectiveBudget } from './budget.js';
import { debriefFileName, renderDebrief } from './debrief.js';
import { OfficeDiscord } from './discord-office.js';
import { buildDigest, dueDigestSlot } from './digest.js';
import { chunkForDiscord, filterOutput, officeOutputSchema, OfficeAnswer } from './output.js';
import { buildOfficePrompt, type QuotedMessage } from './prompt.js';
import { AuditRepo, LedgerRepo, NeedsRepo, StateRepo } from './repos.js';
import { loadRoster, type Roster } from './roster.js';
import { routeMessage } from './router.js';
import { detectInjection } from './sanitize.js';
import type { AgentCard, LedgerEntry, NeedsItem } from './types.js';

type Mask = (s: string) => { text: string; total?: number };
type Log = Pick<FastifyBaseLogger, 'warn' | 'error'>;

export type OfficeReader = Pick<ChatSource, 'messagesSince'>;
export type OfficeWriter = Pick<OfficeDiscord, 'me' | 'getMessage' | 'react' | 'startThread' | 'send' | 'sendAsPersona' | 'reactionUsers' | 'editMessage' | 'reactionCounts'>
  & Partial<Pick<OfficeDiscord, 'botRoleIds'>>;
export type OfficeRun = (spec: RunSpec, onEvent: (e: RunEvent) => void) => RunHandle;

export interface OfficeDeps { reader?: OfficeReader; writer?: OfficeWriter; run?: OfficeRun; now?: () => number }

export type OfficeState = 'on' | 'off' | 'error';

export interface AgentView {
  id: string; name: string; role: string; level: AgentCard['level']; paused: boolean; channels: string[];
  runsToday: number; maxRunsDay: number; usdMonth: number; maxUsdMonth: number;
  /** Share of thumbs-up among judged answers (0..1); null while nothing was judged. */
  precision: number | null; judged: number;
  /** Share of runs that raised the andon cord (0..1); null without runs. */
  andonRate: number | null; lastRunAt?: string;
}

export interface OfficeAgents { enabled: boolean; state: OfficeState; reason?: string; agents: AgentView[]; errors: Array<{ file?: string; error: string }> }

const DAY = 86_400_000;
const MAX_AGE_MS = DAY;           // older chat messages are never answered
const FEEDBACK_WINDOW_MS = 72 * 3_600_000;
const FEEDBACK_EVERY_MS = 60_000;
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
  private botRoleIds = new Set<string>();
  private startedAt = 0;
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;
  private draining: Promise<void> | undefined;
  private lastFeedbackAt = 0;
  private lastPruneAt = 0;
  /** Quoted messages of queued runs (kept in memory; a restart drops them and the run goes without the quote). */
  private readonly quotes = new Map<string, QuotedMessage[]>();
  private readonly active = new Set<RunHandle>();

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
  }

  private get o() { return this.cfg.office; }
  private channelIds(): string[] { return [...new Set(this.o.channels.map(c => c.id))]; }
  /** Channels the office may write to: its own plus the phone-approvals channel when that is on. */
  private writableChannelIds(): string[] {
    const a = this.o.approvals;
    return [...new Set([...this.channelIds(), ...(a.enabled && a.channelId ? [a.channelId] : [])])];
  }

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
      this.writer ??= new OfficeDiscord(token!, new Set(this.writableChannelIds()));
      this.reader ??= discordChat(token!, this.cfg.discord.guildId);
      await this.ledgerRepo.failOrphans();
      this.reloadRoster();
      this.botUserId = (await this.writer.me()).id;
      await this.stateRepo.set('bot', { id: this.botUserId });
      // Optional: without it only the bot user mention (or agent:<id>) commands the office.
      this.botRoleIds = new Set(await this.writer.botRoleIds?.(this.channelIds(), this.botUserId)
        .catch(e => { this.log.warn({ err: errMsg(e) }, 'office could not read the bot role'); return []; }) ?? []);
    } catch (e) {
      this.state = 'error'; this.reason = errMsg(e);
      this.log.warn({ err: this.reason }, 'office could not start');
      return;
    }
    this.state = 'on'; this.reason = undefined;
    this.startedAt = this.now();
    this.timer = setInterval(() => void this.tick().catch(e => this.log.warn({ err: errMsg(e) }, 'office tick failed')), this.o.pollSec * 1000);
  }

  stop(): void {
    clearInterval(this.timer);
    for (const h of this.active) h.cancel();
  }

  private reloadRoster(): void {
    this.roster = loadRoster(this.o.agentsDir, process.env);
  }

  /** Resolves when the queue of runs is empty (tests and shutdown). */
  async idle(): Promise<void> {
    while (this.draining) await this.draining;
  }

  // ---------- polling ----------

  async tick(): Promise<void> {
    if (this.state !== 'on' || this.ticking) return;
    this.ticking = true;
    try {
      this.reloadRoster();
      for (const ch of this.channelIds()) await this.pollChannel(ch).catch(e => this.log.warn({ err: errMsg(e) }, 'office poll failed'));
      this.drain();
      await this.collectFeedback().catch(e => this.log.warn({ err: errMsg(e) }, 'office feedback failed'));
      await this.maybeDigest().catch(e => this.log.warn({ err: errMsg(e) }, 'office digest failed'));
      await this.maybePrune().catch(e => this.log.warn({ err: errMsg(e) }, 'office prune failed'));
    } finally {
      this.ticking = false;
    }
  }

  private async pausedSet(): Promise<Set<string>> {
    const out = new Set<string>();
    for (const c of this.roster.cards) if ((await this.stateRepo.get<{ paused: boolean }>(`agent:${c.id}`))?.paused) out.add(c.id);
    return out;
  }

  private async pollChannel(channelId: string): Promise<void> {
    const key = `cursor:${channelId}`;
    const cursor = await this.stateRepo.get<{ lastId?: string; lastMs?: number }>(key);
    const sinceMs = cursor?.lastMs ?? this.startedAt;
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

  private async handleMessage(m: ChatMessage, paused: Set<string>): Promise<void> {
    const decision = routeMessage(
      { authorId: m.authorId, isBot: m.isBot, channelId: m.channelId, text: m.text, mentions: m.mentions, roleMentions: m.groupMentions },
      { ownerId: this.o.ownerId, botUserId: this.botUserId, botRoleIds: this.botRoleIds, channels: this.o.channels, cards: this.roster.cards, paused },
    );
    if (decision.action === 'ignore') return;
    if (decision.action === 'ambiguous' || decision.action === 'unknown_agent') {
      await this.audit.append({ agentId: 'none', kind: decision.action, actor: 'system', detail: decision.action === 'ambiguous' ? `candidates: ${decision.candidates.join(', ')}` : 'unknown agent' });
      await this.react(m, EMOJI.stop);
      return;
    }
    if (await this.ledgerRepo.byMessageId(m.id)) return;
    const agentId = decision.agentId;
    const card = this.roster.cards.find(c => c.id === agentId)!;
    const text = decision.action === 'run' ? decision.text : m.text;
    const entry = await this.ledgerRepo.create({
      agentId, level: card.level,
      origin: { provider: 'discord', channelId: m.channelId, messageId: m.id, url: m.url },
      authorId: m.authorId, titleMasked: this.mask(titleOf(text)).text, requestMasked: this.mask(text).text,
      status: decision.action === 'paused' ? 'refused' : 'queued', refusal: decision.action === 'paused' ? 'paused' : undefined,
      model: card.budget.model, tools: [], denied: [], costUsd: 0, durationMs: 0, turns: 0, outputHash: '', replyIds: [], feedback: null,
      maskedCount: this.mask(text).total ?? 0, createdAt: new Date(this.now()),
    });
    if (decision.action === 'paused') {
      await this.audit.append({ agentId, ledgerId: entry._id, kind: 'refused_paused', actor: 'system', detail: 'agent is paused' });
      await this.react(m, EMOJI.stop);
      return;
    }
    await this.react(m, EMOJI.seen);
    await this.audit.append({ agentId, ledgerId: entry._id, kind: 'queued', actor: 'owner', detail: entry.titleMasked });
    const quoted = await this.fetchQuote(m);
    if (quoted) this.quotes.set(entry._id, [quoted]);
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
    try { await this.writer!.react(m.channelId, m.id, emoji); } catch (e) { this.log.warn({ err: errMsg(e) }, 'office reaction failed'); }
  }

  // ---------- running ----------

  private drain(): void {
    if (this.draining) return;
    this.draining = (async () => {
      for (;;) {
        const next = (await this.ledgerRepo.queued())[0];
        if (!next) break;
        await this.process(next).catch(async e => {
          this.log.error({ err: errMsg(e) }, 'office run crashed');
          await this.ledgerRepo.update(next._id, { status: 'failed', error: errMsg(e), endedAt: new Date(this.now()) }).catch(() => undefined);
        });
      }
    })().finally(() => { this.draining = undefined; });
  }

  private async process(entry: LedgerEntry): Promise<void> {
    const card = this.roster.cards.find(c => c.id === entry.agentId);
    const msg = { channelId: entry.origin.channelId, id: entry.origin.messageId };
    const endedAt = () => new Date(this.now());
    if (!card) {
      await this.ledgerRepo.update(entry._id, { status: 'failed', error: 'agent not in the roster', endedAt: endedAt() });
      return;
    }

    // 1. budget
    const b = effectiveBudget(card, this.o);
    const nowMs = this.now();
    const today = await this.ledgerRepo.statsSince(card.id, startOfLocalDay(nowMs, this.cfg.team.tzOffsetMin));
    const month = await this.ledgerRepo.statsSince(card.id, startOfLocalMonth(nowMs, this.cfg.team.tzOffsetMin));
    const over = agentBudgetReason({ agentId: card.id, runsToday: today.runs, maxRunsDay: b.maxRunsDay, usdMonth: month.costUsd, maxUsdMonth: b.maxUsdMonth });
    if (over) {
      await this.refuse(entry, msg, 'budget', 'budget', over);
      return;
    }

    // 2. prompt injection (owner text and quoted messages): never reaches the model
    const quoted = this.quotes.get(entry._id) ?? [];
    this.quotes.delete(entry._id);
    const flagged = detectInjection([entry.requestMasked, ...quoted.map(q => q.text)].join('\n'));
    if (flagged.flagged) {
      await this.refuse(entry, msg, 'injection', 'andon', `possible prompt injection (${flagged.rules.join(', ')})`);
      return;
    }

    // 3. run
    await this.ledgerRepo.update(entry._id, { status: 'running', startedAt: new Date(nowMs) });
    const spec = this.buildSpec(card, entry, quoted);
    if ('error' in spec) {
      await this.fail(entry, msg, spec.error);
      return;
    }
    const used = new Set<string>();
    const denied = new Set<string>();
    const handle = this.run(spec, e => {
      if (e.type === 'tool') used.add(e.name);
      if (e.type === 'denied') denied.add(e.name);
    });
    this.active.add(handle);
    const result = await handle.promise.finally(() => this.active.delete(handle));
    const meta = {
      tools: [...used], denied: [...denied], costUsd: result.usage?.costUsd ?? 0, durationMs: result.usage?.durationMs ?? 0,
      turns: result.usage?.turns ?? 0,
    };
    if (!result.ok) {
      await this.ledgerRepo.update(entry._id, meta);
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

  private buildSpec(card: AgentCard, entry: LedgerEntry, quoted: QuotedMessage[]): RunSpec | { error: string } {
    const { prompt, appendSystemPrompt } = buildOfficePrompt({ card, ownerText: entry.requestMasked, quoted, lang: this.cfg.contentLang });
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
    };
  }

  private async refuse(entry: LedgerEntry, msg: { channelId: string; id: string }, refusal: 'budget' | 'injection', kind: NeedsItem['kind'], detail: string): Promise<void> {
    await this.ledgerRepo.update(entry._id, { status: 'refused', refusal, andonReason: detail.slice(0, 300), endedAt: new Date(this.now()) });
    await this.react(msg, EMOJI.stop);
    await this.audit.append({ agentId: entry.agentId, ledgerId: entry._id, kind: `refused_${refusal}`, actor: 'system', detail });
    await this.needsRepo.create({ kind, agentId: entry.agentId, ledgerId: entry._id, title: entry.titleMasked, detail: this.mask(detail).text, link: entry.origin.url });
  }

  private async fail(entry: LedgerEntry, msg: { channelId: string; id: string }, error: string): Promise<void> {
    const masked = this.mask(error).text.slice(0, 300);
    await this.ledgerRepo.update(entry._id, { status: 'failed', error: masked, endedAt: new Date(this.now()) });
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
      threadId = await this.writer!.startThread(msg.channelId, msg.id, entry.titleMasked || card.name);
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
    });
    await this.react(msg, andon ? EMOJI.stop : EMOJI.ok);
    await this.audit.append({ agentId: card.id, ledgerId: entry._id, kind: andon ? 'andon' : 'answered', actor: 'agent', detail: reason ?? entry.titleMasked });
    if (andon) {
      await this.needsRepo.create({ kind: 'andon', agentId: card.id, ledgerId: entry._id, title: entry.titleMasked, detail: reason ?? '', link: entry.origin.url });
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
  async pause(id: string, paused: boolean, via: 'deck' | 'chat' = 'deck'): Promise<boolean> {
    if (!this.roster.cards.some(c => c.id === id)) return false;
    await this.stateRepo.set(`agent:${id}`, { paused });
    await this.audit.append({ agentId: id, kind: paused ? 'paused' : 'resumed', actor: 'owner', detail: `${paused ? 'paused from the deck' : 'resumed from the deck'}${via === 'chat' ? ' (via chat)' : ''}` });
    return true;
  }

  needs(status: 'open' | 'resolved'): Promise<NeedsItem[]> { return this.needsRepo.list(status); }

  async resolve(id: string, resolution: 'done' | 'dismissed', via: 'deck' | 'chat' = 'deck'): Promise<NeedsItem | null> {
    const item = await this.needsRepo.resolve(id, resolution);
    if (item) await this.audit.append({ agentId: item.agentId, ledgerId: item.ledgerId, kind: `needs_${resolution}`, actor: 'owner', detail: `${item.title}${via === 'chat' ? ' (via chat)' : ''}` });
    return item;
  }

  /** The Discord writer, only while the office is running (used by the phone approvals). */
  chatWriter(): OfficeWriter | undefined { return this.state === 'on' ? this.writer : undefined; }

  /** The bot's own chat user id ('' until the office started). */
  botId(): string { return this.botUserId; }

  /** Ids of the agents in the roster. */
  agentIds(): string[] { return this.roster.cards.map(c => c.id); }

  ledger(limit: number, agentId?: string): Promise<LedgerEntry[]> { return this.ledgerRepo.recent(limit, agentId); }
}

/** Snowflake-aware comparison (Discord ids); falls back to string comparison. */
function isOlderOrSame(id: string, than: string): boolean {
  try { return BigInt(id) <= BigInt(than); } catch { return id <= than; }
}
