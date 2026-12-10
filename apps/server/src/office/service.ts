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
import { isProductionBase } from '../agents/dispatcher.js';
import { taskBranch } from '../agents/task.js';
import { insideGitTree } from '../agents/worktree.js';
import { normEmoji } from '../approvals/rules.js';
import { pick } from '../domain/lang.js';
import { agentBudgetReason, startOfLocalDay, startOfLocalMonth } from '../agents/limits.js';
import { deckRoute, makeAlert, type AlertHub } from '../notify/alert-hub.js';
import { discordChat, titleOf, type ChatMessage, type ChatSource } from '../sources/chat.js';
import type { GitHubClient } from '../sources/github.js';
import type { DeckStore } from '../store/store.js';
import { execCmd } from '../util/exec.js';
import { readSkill } from '../agents/kit.js';
import type { OfficeAgentsPort } from './agents-port.js';
import { effectiveBudget } from './budget.js';
import { chooseAction, emojisFor, isTerminal, parseThreadReply, renderForwarded, renderStatus, runLink, stateKeyOf } from './coordinator.js';
import { collectDailyEvidence, confidenceFrom, DAILY_FALLBACK_FORMAT, stripPrefix } from './daily.js';
import { collectDigestInput, DIGEST_FALLBACK_FORMAT, wrapCode } from './daily-digest.js';
import { debriefFileName, renderDebrief } from './debrief.js';
import { OfficeDiscord } from './discord-office.js';
import { buildDigest, dueDigestSlot } from './digest.js';
import { chunkForDiscord, filterOutput, officeOutputSchema, OfficeAnswer } from './output.js';
import { buildOfficePrompt, type PromptContext, type QuotedMessage } from './prompt.js';
import { AuditRepo, LedgerRepo, NeedsRepo, StateRepo } from './repos.js';
import { loadRoster, type Roster } from './roster.js';
import { routeMessage } from './router.js';
import { detectInjection } from './sanitize.js';
import type { AgentCard, LedgerDelegation, LedgerEntry, NeedsItem } from './types.js';

type Mask = (s: string) => { text: string; total?: number };
type Log = Pick<FastifyBaseLogger, 'warn' | 'error'>;

export type OfficeReader = Pick<ChatSource, 'messagesSince'>;
export type OfficeWriter = Pick<OfficeDiscord, 'me' | 'getMessage' | 'react' | 'startThread' | 'send' | 'sendAsPersona' | 'reactionUsers' | 'editMessage' | 'reactionCounts' | 'allowThread'>
  & Partial<Pick<OfficeDiscord, 'botRoleIds'>>;
export type OfficeRun = (spec: RunSpec, onEvent: (e: RunEvent) => void) => RunHandle;

export interface OfficeDeps {
  reader?: OfficeReader; writer?: OfficeWriter; run?: OfficeRun; now?: () => number;
  /** Lists the owner's PRs for the personal daily; without it the daily has only the git evidence. */
  gh?: Pick<GitHubClient, 'rest'>;
  /** Process runner of the personal daily (git); tests inject a fake. */
  exec?: typeof execCmd;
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

export interface OfficeAgents { enabled: boolean; state: OfficeState; reason?: string; agents: AgentView[]; errors: Array<{ file?: string; error: string }> }

const DAY = 86_400_000;
const MAX_AGE_MS = DAY;           // older chat messages are never answered
const FEEDBACK_WINDOW_MS = 72 * 3_600_000;
const FEEDBACK_EVERY_MS = 60_000;
const WATCH_DAYS = 7;
const EMOJI = { seen: '👀', ok: '✅', stop: '🛑', up: '👍', down: '👎' } as const;
const MAX_CHAT_ITEMS = 10;       // entries looked at per tick for owner reactions and thread replies
const MAX_NOTES = 4000;
const PR_URL_RE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/;
const FOLDER_TOKEN_RE = /(?:^|\s)pasta:(\S*)/i;
const FOLDER_SLUG_RE = /^[\w][\w.-]*$/;
/** Prefixes of the docs/runbook requests (the deck's agent follows them: files only, nothing is executed). */
const FILES_PREFIX = {
  docs: 'Produce documentation and diagrams only (Markdown, HTML and draw.io .drawio files). No application code. Write only inside the current folder.',
  runbook: 'Produce a step-by-step runbook (PASSO-A-PASSO.md) as a checklist a human executes. Never execute any step and do not run commands. Write only inside the current folder.',
} as const;
const withoutAction = (d: LedgerDelegation): LedgerDelegation => { const { action: _a, ...rest } = d; return rest; };

/** What a daily or digest run gets besides the owner's text (see prepareReport). */
interface Report { mode: 'daily' | 'dailyDigest'; ownerText: string; skill: string; context: PromptContext }

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 300);

export class OfficeService {
  private readonly ledgerRepo: LedgerRepo;
  private readonly audit: AuditRepo;
  private readonly needsRepo: NeedsRepo;
  private readonly stateRepo: StateRepo;
  private readonly run: OfficeRun;
  private readonly now: () => number;
  private readonly gh: Pick<GitHubClient, 'rest'> | undefined;
  private readonly exec: typeof execCmd | undefined;
  private reader: OfficeReader | undefined;
  private writer: OfficeWriter | undefined;
  private agentsPort: OfficeAgentsPort | undefined;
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
    this.gh = deps.gh;
    this.exec = deps.exec;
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
      // The set of writable threads lives in memory: without this, updates of delegated work fail after a restart.
      for (const e of await this.ledgerRepo.delegatedOpen(500)) if (e.origin.threadId) this.writer.allowThread(e.origin.threadId);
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

  /** The deck's agents (built after the office, see app.ts). Without them, cards that delegate fail with a clear reason. */
  attachAgents(port: OfficeAgentsPort): void { this.agentsPort = port; }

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
      await this.watchDelegations().catch(e => this.log.warn({ err: errMsg(e) }, 'office delegations failed'));
      await this.readThreads().catch(e => this.log.warn({ err: errMsg(e) }, 'office thread replies failed'));
      await this.checkActions().catch(e => this.log.warn({ err: errMsg(e) }, 'office run reactions failed'));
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
      authorId: m.authorId, repo: decision.action === 'run' ? decision.repo : undefined, titleMasked: this.mask(titleOf(text)).text, requestMasked: this.mask(text).text,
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

    // 2b. cards that hand the work to the deck's agents
    if (card.executor !== 'answer' && card.executor !== 'daily' && card.executor !== 'dailyDigest') {
      await this.delegate(entry, card, msg, quoted);
      return;
    }

    // 3. run
    await this.ledgerRepo.update(entry._id, { status: 'running', startedAt: new Date(nowMs) });
    let report: Report | undefined;
    if (card.executor !== 'answer') {
      try {
        const prepared = await this.prepareReport(card, entry, nowMs);
        if ('direct' in prepared) {
          await this.answer(entry, card, msg, { answer: prepared.direct, confidence: 'high', andon: { raised: false } },
            { tools: [], denied: [], costUsd: 0, durationMs: 0, turns: 0 });
          return;
        }
        report = prepared;
      } catch (e) {
        await this.fail(entry, msg, errMsg(e));
        return;
      }
    }
    const spec = this.buildSpec(card, entry, quoted, report);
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
    await this.answer(entry, card, msg, parsed.value, meta, { code: !!report });
  }

  /**
   * Daily and digest cards: the code gathers the data (the model has no tools). Never asks the owner: a daily without a given
   * confidence goes out with `?/5`, a digest without input is answered right away without calling the model.
   */
  private async prepareReport(card: AgentCard, entry: LedgerEntry, nowMs: number): Promise<Report | { direct: string }> {
    const lang = this.cfg.contentLang;
    const request = stripPrefix(entry.requestMasked, card.triggers.prefixes);
    if (card.executor === 'daily') {
      const evidence = await collectDailyEvidence(this.cfg, { exec: this.exec, gh: this.gh, now: nowMs, mask: this.mask });
      const confidence = confidenceFrom(request);
      return {
        mode: 'daily', ownerText: request || '(daily)', skill: readSkill(this.cfg, 'daily') ?? DAILY_FALLBACK_FORMAT,
        context: { trusted: true, text: `${evidence}\n\n${confidence ? `Confiança informada pelo dono: ${confidence}/5` : 'Confiança informada pelo dono: (não informada)'}` },
      };
    }
    const input = await collectDigestInput({ text: request, reader: this.reader!, cfg: this.cfg, now: nowMs, mask: this.mask });
    if (!input) return { direct: pick(lang, 'No daily in the channel today and nothing pasted.', 'Nenhuma daily hoje no canal e nada colado.') };
    return {
      mode: 'dailyDigest', ownerText: input.source === 'pasted' ? '(the dailies are in the input)' : request || '(digest)',
      skill: readSkill(this.cfg, 'dailyDigest') ?? DIGEST_FALLBACK_FORMAT, context: { trusted: false, text: input.text, source: input.source },
    };
  }

  private buildSpec(card: AgentCard, entry: LedgerEntry, quoted: QuotedMessage[], report?: Report): RunSpec | { error: string } {
    const { prompt, appendSystemPrompt } = buildOfficePrompt({
      card, ownerText: report?.ownerText ?? entry.requestMasked, quoted, lang: this.cfg.contentLang,
      ...(report ? { context: report.context, skill: report.skill, mode: report.mode } : {}),
    });
    // Report cards have no tools at all (the code gathered the data), whatever the card says.
    const tools = report ? { builtin: [] as string[], mcp: {} as AgentCard['tools']['mcp'] } : card.tools;
    const servers = Object.keys(tools.mcp);
    let mcpConfig: Record<string, unknown> | undefined;
    if (servers.length) {
      try {
        const file = JSON.parse(fs.readFileSync(this.o.mcpConfigFile, 'utf8')) as { mcpServers?: Record<string, unknown> };
        mcpConfig = Object.fromEntries(Object.entries(file.mcpServers ?? {}).filter(([k]) => servers.includes(k)));
      } catch {
        return { error: 'MCP config is missing or invalid (OFFICE_MCP_CONFIG)' };
      }
    }
    const allowedTools = [...tools.builtin];
    const disallowedTools = [...ALWAYS_DENIED];
    for (const [srv, t] of Object.entries(tools.mcp)) {
      for (const a of t.allow) allowedTools.push(`mcp__${srv}__${a}`);
      for (const d of t.deny) disallowedTools.push(`mcp__${srv}__${d}`);
    }
    return {
      prompt, appendSystemPrompt, cwd: path.join(os.homedir(), '.agent-board', 'office', card.id), model: card.budget.model,
      tools: tools.builtin, allowedTools, disallowedTools, mcpConfig, jsonSchema: officeOutputSchema,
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

  /** Posts in the thread as the card (persona webhook when configured) or as the bot. Returns the message id. */
  private async postInThread(card: AgentCard, channelId: string, threadId: string, text: string): Promise<string> {
    const webhook = this.personaWebhook(card, channelId);
    const sent = webhook
      ? await this.writer!.sendAsPersona(webhook, threadId, { content: text, username: card.name, ...(card.persona.avatar ? { avatarUrl: card.persona.avatar } : {}) })
      : await this.writer!.send(threadId, text);
    return sent.id;
  }

  // ---------- delegation to the deck's agents ----------

  /** The office does not execute: it creates a request for the deck's agents and reports back in a thread. */
  private async delegate(entry: LedgerEntry, card: AgentCard, msg: { channelId: string; id: string }, quoted: QuotedMessage[]): Promise<void> {
    const port = this.agentsPort;
    if (!port) return this.fail(entry, msg, 'agents are not available');
    const executor = card.executor;
    if (executor === 'answer' || executor === 'daily' || executor === 'dailyDigest') return this.fail(entry, msg, `executor "${executor}" does not delegate`);
    let prUrl: string | undefined;
    let files: { targetDir: string; text: string } | undefined;
    if (executor === 'task' || executor === 'docs' || executor === 'runbook') {
      // For docs/runbook `repo:` is only a context repo (read, never written).
      if (entry.repo && !port.resolveRepoPath(entry.repo)) return this.fail(entry, msg, `repo ${entry.repo} not found under REPOS_ROOT or REPOS`);
    }
    if (executor === 'docs' || executor === 'runbook') {
      const token = FOLDER_TOKEN_RE.exec(entry.requestMasked)?.[1];
      if (token !== undefined && (!FOLDER_SLUG_RE.test(token) || token.includes('..'))) return this.fail(entry, msg, 'invalid pasta: use letters, digits, "-", "_" and "." (no "..")');
      const slug = token ?? `${taskBranch(0, entry.titleMasked).replace(/^agent\/0-?/, '') || executor}-${new Date(this.now()).toISOString().slice(0, 10)}`;
      const targetDir = path.join(this.o.outputDir, executor === 'docs' ? 'docs' : 'runbooks', slug);
      if (insideGitTree(targetDir)) return this.fail(entry, msg, 'OFFICE_OUTPUT_DIR is inside a git repository: set a private folder outside git');
      files = { targetDir, text: stripPrefix(entry.requestMasked, card.triggers.prefixes).replace(new RegExp(FOLDER_TOKEN_RE.source, 'gi'), ' ').replace(/[ \t]+/g, ' ').trim() };
    } else if (executor === 'review') {
      prUrl = PR_URL_RE.exec(entry.requestMasked)?.[0];
      if (!prUrl) return this.fail(entry, msg, 'give the PR URL');
    }
    try {
      // Thread first: if it cannot be created nothing is left running with nobody to report to.
      const threadId = await this.writer!.startThread(msg.channelId, msg.id, entry.titleMasked || card.name);
      const now = new Date(this.now());
      // A review has no request: the run starts right away and is watched by its id. The PENDING review on GitHub stays a click in the deck.
      const handle: { requestId?: string; runId?: string } = executor === 'review'
        ? { runId: (await port.startReview({ prUrl: prUrl! })).id }
        : files ? {
          // Triage is already done (no model, no repo choice) and the plan is auto-approved: the deck's agent writes into the private folder.
          requestId: await port.createRequest({
            source: { kind: 'chat', provider: 'discord', channelId: entry.origin.channelId, messageId: entry.origin.messageId, url: entry.origin.url },
            sourceKey: `chat:${entry.origin.messageId}`,
            title: entry.titleMasked,
            body: quoted.map(q => `${q.author ?? ''}: ${q.text}`).join('\n\n'),
            userPrompt: `${FILES_PREFIX[executor as 'docs' | 'runbook']}\n\n${files.text || entry.titleMasked}`,
            answers: [],
            contextRepo: entry.repo,
            userPriority: false,
            autoApprovePlan: true,
            status: 'queued',
            triage: { executable: true, repo: null, flow: 'docs', risk: 'low', priority: 3, acceptance: [], question: null },
            mode: 'docs',
            targetDir: files.targetDir,
            origin: { ledgerId: entry._id },
            createdAt: now,
            updatedAt: now,
          }),
        }
        : {
          requestId: await port.createRequest({
            source: { kind: 'chat', provider: 'discord', channelId: entry.origin.channelId, messageId: entry.origin.messageId, url: entry.origin.url },
            sourceKey: `chat:${entry.origin.messageId}`,
            title: entry.titleMasked,
            body: quoted.map(q => `${q.author ?? ''}: ${q.text}`).join('\n\n'),
            userPrompt: entry.requestMasked,
            answers: [],
            repoHint: entry.repo,
            userPriority: false,
            autoApprovePlan: false,
            status: 'triaging',
            origin: { ledgerId: entry._id },
            createdAt: now,
            updatedAt: now,
          }),
        };
      const first = await this.postInThread(card, msg.channelId, threadId, renderForwarded({ card, repo: entry.repo, pr: prUrl, folder: files?.targetDir, lang: this.cfg.contentLang, port: this.cfg.port }));
      await this.ledgerRepo.update(entry._id, {
        status: 'delegated', origin: { ...entry.origin, threadId }, replyIds: [first],
        delegation: { executor, ...handle, posted: [], watchUntil: new Date(now.getTime() + WATCH_DAYS * DAY) },
      });
      await this.audit.append({ agentId: card.id, ledgerId: entry._id, kind: 'delegated', actor: 'system', detail: `${card.executor}: ${entry.titleMasked}` });
    } catch (e) {
      await this.fail(entry, msg, `could not delegate: ${errMsg(e)}`);
    }
  }

  /** Reports each new state of the delegated work once in its thread; retried on the next tick when the post fails. */
  private async watchDelegations(): Promise<void> {
    const port = this.agentsPort;
    if (!port) return;
    for (const e of await this.ledgerRepo.delegatedOpen(50)) {
      const d = e.delegation;
      if (!d) continue;
      const nowMs = this.now();
      if (nowMs > new Date(d.watchUntil).getTime()) {
        await this.ledgerRepo.update(e._id, { status: 'answered', endedAt: new Date(nowMs) });
        continue;
      }
      const req = d.requestId ? await port.getRequest(d.requestId).catch(() => null) : null;
      const runId = d.runId ?? req?.runId;
      const run = runId ? await port.getRun(runId).catch(() => null) : null;
      let delegation = d;
      if (runId !== d.runId) {
        delegation = { ...d, runId };
        await this.ledgerRepo.update(e._id, { delegation });
      }
      const key = stateKeyOf(req, run);
      if (!key || d.posted.includes(key)) continue;
      const card = this.roster.cards.find(c => c.id === e.agentId);
      const threadId = e.origin.threadId;
      if (!card || !threadId) continue;
      // docs/runbook: the deck already approved the plan; when it is ready the files are copied to the private folder (once) and the next state is posted.
      if (key === 'ready' && (d.executor === 'docs' || d.executor === 'runbook')) {
        await this.applyFiles(port, e, d, card, threadId, runId, run);
        continue;
      }
      // Owner reactions: only on work of the 'task' executor; never offered on no-LLM-trace repos, non-git workspaces or production bases.
      const task = run?.task;
      const chatOn = this.o.runReactions && d.executor === 'task';
      const prodBase = !!task && isProductionBase(task.base, this.cfg.deploy.prodBranches);
      const offer: 'approve' | 'open_pr' | undefined = !chatOn || !task ? undefined
        : key === 'awaiting_approval' && task.plan ? 'approve'
        : key === 'ready' && !task.noLlmTrace && !task.copyOf && (task.workspace ?? 'git') === 'git' && !prodBase ? 'open_pr'
        : undefined;
      const text = renderStatus(key, {
        title: e.titleMasked, card, req, run, runId, lang: this.cfg.contentLang, port: this.cfg.port, mask: this.mask, reactions: chatOn, prodBase,
      });
      try {
        // A message that offers an action is posted by the bot itself (never through a persona webhook): reactions count only on it.
        const id = offer ? (await this.writer!.send(threadId, text)).id : await this.postInThread(card, e.origin.channelId, threadId, text);
        delegation = { ...withoutAction(delegation), posted: [...d.posted, key], ...(offer ? { action: { kind: offer, messageId: id } } : {}) };
        const patch: Partial<Omit<LedgerEntry, '_id'>> = { delegation, replyIds: [...e.replyIds, id] };
        if (isTerminal(key, run)) {
          const bad = ['failed', 'discarded', 'timeout', 'cancelled'].includes(key);
          Object.assign(patch, { status: bad ? 'failed' : 'answered', endedAt: new Date(nowMs), ...(bad ? { error: this.mask(text).text.slice(0, 300) } : {}) });
          await this.react({ channelId: e.origin.channelId, id: e.origin.messageId }, bad ? EMOJI.stop : EMOJI.ok);
          if (key === 'failed') {
            await this.needsRepo.create({ kind: 'andon', agentId: e.agentId, ledgerId: e._id, title: e.titleMasked, detail: this.mask(run?.task?.error ?? run?.result?.error ?? req?.error ?? 'delegated work failed').text.slice(0, 300), link: e.origin.url });
          }
        }
        await this.ledgerRepo.update(e._id, patch);
        await this.audit.append({ agentId: e.agentId, ledgerId: e._id, kind: `delegation_${key.split(':')[0]}`, actor: 'system', detail: e.titleMasked });
        if (offer) for (const emoji of emojisFor(offer)) await this.react({ channelId: threadId, id }, emoji);
      } catch (err) {
        this.log.warn({ err: errMsg(err) }, 'office could not report delegated work');
      }
    }
  }

  /**
   * docs/runbook run finished: copies the files to the private output folder, once (recorded BEFORE the effect), with a backup of what
   * is overwritten. Only files are copied; nothing generated is ever executed. The thread gets the path, never the file.
   */
  private async applyFiles(port: OfficeAgentsPort, e: LedgerEntry, d: LedgerDelegation, card: AgentCard, threadId: string, runId: string | undefined, run: Awaited<ReturnType<OfficeAgentsPort['getRun']>>): Promise<void> {
    const key = `apply:${runId}`;
    if (!runId || (d.acted ?? []).includes(key)) return;
    await this.ledgerRepo.update(e._id, { delegation: { ...d, acted: [...(d.acted ?? []), key] } });
    try {
      const target = run?.task?.targetPath;
      const inside = !!target && path.resolve(target).startsWith(path.resolve(this.o.outputDir) + path.sep);
      if (!inside) throw new Error('the target folder is not inside OFFICE_OUTPUT_DIR');
      await port.applyToFolder(runId);
      await this.audit.append({ agentId: e.agentId, ledgerId: e._id, kind: 'delegation_apply', actor: 'system', detail: e.titleMasked });
    } catch (err) {
      const text = `🛑 ${pick(this.cfg.contentLang, 'Could not copy the files to the output folder', 'Não consegui copiar os arquivos para a pasta de saída')}: ${this.mask(errMsg(err)).text}. Deck: ${runLink(this.cfg.port, runId)}`;
      try {
        const id = await this.postInThread(card, e.origin.channelId, threadId, text);
        await this.ledgerRepo.update(e._id, { status: 'failed', endedAt: new Date(this.now()), error: text.slice(0, 300), replyIds: [...e.replyIds, id] });
        await this.react({ channelId: e.origin.channelId, id: e.origin.messageId }, EMOJI.stop);
        await this.needsRepo.create({ kind: 'andon', agentId: e.agentId, ledgerId: e._id, title: e.titleMasked, detail: text.slice(0, 300), link: e.origin.url });
      } catch (postErr) {
        this.log.warn({ err: errMsg(postErr) }, 'office could not report delegated work');
      }
    }
  }

  /** Adds a line to one of the bot's own messages (best effort). */
  private async noteOn(threadId: string, messageId: string, note: string): Promise<void> {
    try {
      const m = await this.writer!.getMessage(threadId, messageId);
      await this.writer!.editMessage(threadId, messageId, `${m.content}\n— ${note}`.slice(0, 2000));
    } catch (e) {
      this.log.warn({ err: errMsg(e) }, 'office could not edit its message');
    }
  }

  /**
   * Replies of the owner in the thread of delegated work: an answer to the triage question (`repo:<name>` names the repository)
   * or a note that goes with the plan approval. Only the owner counts; text goes through the mask and the injection detector.
   */
  private async readThreads(): Promise<void> {
    const port = this.agentsPort;
    const owner = this.o.ownerId;
    if (!port || !owner || !this.o.runReactions) return;
    let n = 0;
    for (const e of await this.ledgerRepo.delegatedOpen(50)) {
      const d = e.delegation;
      const threadId = e.origin.threadId;
      if (!d || !threadId || d.executor !== 'task') continue;
      const req = d.requestId ? await port.getRequest(d.requestId).catch(() => null) : null;
      const runId = d.runId ?? req?.runId;
      const run = runId ? await port.getRun(runId).catch(() => null) : null;
      const waitingInput = !run && req?.status === 'needs_input';
      const waitingPlan = run?.task?.phase === 'awaiting_approval';
      if (!waitingInput && !waitingPlan) continue;
      if (++n > MAX_CHAT_ITEMS) break;
      try {
        const since = d.threadReadMs ?? new Date(e.createdAt).getTime();
        const msgs = (await this.reader!.messagesSince(threadId, since, 50)).filter(m => m.authorId === owner && !m.isBot);
        if (!msgs.length) continue;
        const readMs = Math.max(...msgs.map(m => Date.parse(m.at) || this.now())) + 1;
        let delegation: LedgerDelegation = { ...d, threadReadMs: readMs };
        const texts: string[] = [];
        let repo: string | undefined;
        for (const m of msgs) {
          const masked = this.mask(m.text).text.trim();
          if (!masked) continue;
          if (detectInjection(masked).flagged) {
            const card = this.roster.cards.find(c => c.id === e.agentId);
            if (card) await this.postInThread(card, e.origin.channelId, threadId, `🛑 ${pick(this.cfg.contentLang, 'text ignored (possible prompt injection)', 'texto ignorado (possível prompt injection)')}`)
              .catch(err => this.log.warn({ err: errMsg(err) }, 'office could not post in the thread'));
            continue;
          }
          const parsed = parseThreadReply(masked);
          if (parsed.repo) repo = parsed.repo;
          if (parsed.text) texts.push(parsed.text);
        }
        if (waitingInput && (texts.length || repo)) {
          // Same as the deck's PATCH /api/agent-requests/:id; a request that left needs_input meanwhile answers false.
          await port.answerRequest(d.requestId!, { answer: texts.join('\n').slice(0, 4000) || undefined, repoHint: repo });
          await this.audit.append({ agentId: e.agentId, ledgerId: e._id, kind: 'chat_answer', actor: 'owner', detail: e.titleMasked });
        } else if (waitingPlan && texts.length) {
          delegation = { ...delegation, notes: [...(d.notes ?? []), ...texts] };
        }
        await this.ledgerRepo.update(e._id, { delegation });
      } catch (err) {
        this.log.warn({ err: errMsg(err) }, 'office could not read the thread');
      }
    }
  }

  /**
   * Owner reactions on the bot's message of a delegated work: ✅ approve the plan, 🗑️ discard, 🚀 open the DRAFT PR.
   * Recorded BEFORE the effect (a second tick does nothing) and the run phase is checked again right before acting.
   * Never merges; never opens a PR on a no-LLM-trace repo, a non-git workspace or a production base.
   */
  private async checkActions(): Promise<void> {
    const port = this.agentsPort;
    const owner = this.o.ownerId;
    if (!port || !owner || !this.o.runReactions) return;
    let n = 0;
    for (const e of await this.ledgerRepo.delegatedOpen(50)) {
      if (!e.delegation?.action || !e.origin.threadId) continue;
      if (++n > MAX_CHAT_ITEMS) break;
      try { await this.checkAction(port, owner, e, e.delegation, e.origin.threadId); } catch (err) { this.log.warn({ err: errMsg(err) }, 'office could not check reactions'); }
    }
  }

  private async checkAction(port: OfficeAgentsPort, owner: string, e: LedgerEntry, d0: LedgerDelegation, threadId: string): Promise<void> {
    const w = this.writer!;
    const { kind, messageId } = d0.action!;
    const runId = d0.runId;
    if (!runId) return;
    let d = d0;
    const save = async (next: LedgerDelegation) => { d = next; await this.ledgerRepo.update(e._id, { delegation: next }); };

    // Only the owner counts: the bot's own reaction and anyone else's are ignored (count > 1 means someone besides the bot).
    const wanted = emojisFor(kind).map(normEmoji);
    const reacted = new Set<string>();
    for (const r of await w.reactionCounts(threadId, messageId)) {
      if (!wanted.includes(normEmoji(r.emoji)) || r.count <= 1) continue;
      if ((await w.reactionUsers(threadId, messageId, r.emoji)).includes(owner)) reacted.add(normEmoji(r.emoji));
    }
    const act = chooseAction(kind, reacted);
    if (!act) return;
    const acted = d.acted ?? [];
    if (act === 'ambiguous') {
      const key = `ambiguous:${kind}:${runId}`;
      if (acted.includes(key)) return;
      await save({ ...d, acted: [...acted, key] });
      await this.noteOn(threadId, messageId, pick(this.cfg.contentLang, 'keep only one reaction', 'mantenha só uma reação'));
      return;
    }
    const key = `${act}:${runId}`;
    if (acted.includes(key)) return;

    // The run may have moved on (approved in the deck, PR opened...): then the reaction means nothing.
    const t = (await port.getRun(runId).catch(() => null))?.task;
    const phase = kind === 'approve' ? 'awaiting_approval' : 'ready';
    const blocked = act === 'open_pr' && !!t && (t.noLlmTrace || !!t.copyOf || (t.workspace ?? 'git') !== 'git'
      || isProductionBase(t.base, this.cfg.deploy.prodBranches) || port.isNoLlmTrace(t.repo, t.repoPath));
    if (!t || t.phase !== phase || blocked) { await save(withoutAction(d)); return; }

    await save({ ...d, acted: [...acted, key] });
    await this.audit.append({ agentId: e.agentId, ledgerId: e._id, kind: `chat_${act}`, actor: 'owner', detail: e.titleMasked });
    try {
      if (act === 'approve') await port.approveTask(runId, (d.notes ?? []).join('\n\n').slice(0, MAX_NOTES) || undefined);
      else if (act === 'discard') await port.discardTask(runId);
      else await port.openTaskPr(runId);
      await save({ ...withoutAction(d), ...(act === 'approve' ? { notes: [] } : {}) });
      await this.noteOn(threadId, messageId, `${act} ${pick(this.cfg.contentLang, 'by the owner at', 'pelo dono às')} ${new Date(this.now()).toISOString().slice(11, 16)} UTC`);
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode === 429) {
        await save({ ...d, acted }); // concurrency limit: try again on the next tick
        return;
      }
      await save(withoutAction(d));
      const card = this.roster.cards.find(c => c.id === e.agentId);
      const text = `🛑 ${this.mask(errMsg(err)).text}`;
      if (card) await this.postInThread(card, e.origin.channelId, threadId, text).catch(x => this.log.warn({ err: errMsg(x) }, 'office could not post in the thread'));
    }
  }

  private async answer(
    entry: LedgerEntry, card: AgentCard, msg: { channelId: string; id: string }, ans: OfficeAnswer,
    meta: { tools: string[]; denied: string[]; costUsd: number; durationMs: number; turns: number },
    opts: { code?: boolean } = {},
  ): Promise<void> {
    // code: a report (daily, digest) goes out inside ```md fences, without the sources list.
    const raw = !opts.code && ans.sources?.length ? `${ans.answer}\n\n${ans.sources.map(s => `- ${s}`).join('\n')}` : ans.answer;
    const text = filterOutput(raw, { allowedLinks: card.data.allowedLinks, mask: this.mask });
    const andon = ans.andon.raised;
    const reason = andon ? this.mask(ans.andon.reason ?? 'the agent raised the andon cord').text.slice(0, 300) : undefined;
    const replyIds: string[] = [];
    let threadId: string | undefined;
    try {
      threadId = await this.writer!.startThread(msg.channelId, msg.id, entry.titleMasked || card.name);
      const webhook = this.personaWebhook(card, msg.channelId);
      for (const chunk of opts.code ? wrapCode(text || '(empty answer)') : chunkForDiscord(text || '(empty answer)')) {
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
