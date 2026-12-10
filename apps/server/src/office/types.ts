// Shared types of the office (agents with a role, budget and ledger; only the owner commands them).
export type { OfficeAnswer } from './output.js';

export type AgentLevel = 'intern' | 'junior' | 'senior';

/** What a card does: answer in chat itself, or hand the work to the deck's agents (task, review, docs, runbook). */
export type OfficeExecutor = 'answer' | 'task' | 'review' | 'daily' | 'dailyDigest' | 'docs' | 'runbook';

/** Masks personal data and secrets; the office only needs the resulting text. */
export type MaskFn = (s: string) => { text: string };

export interface AgentCard {
  id: string;
  name: string;
  role: string;
  persona: { avatar?: string | undefined; tone?: string | undefined };
  level: AgentLevel;
  executor: OfficeExecutor;
  goal: string;
  /** `prefixes`: lowercase first words that pick this card when several share a channel (e.g. `daily`). */
  triggers: { channels: string[]; mention: boolean; prefixes: string[] };
  tools: { builtin: string[]; mcp: Record<string, { allow: string[]; deny: string[] }> };
  permissions: { write: string[]; propose: string[]; forbidden: string[] };
  /** Names of environment variables the agent process may receive. */
  credentials: string[];
  budget: { model: string; maxRunsDay?: number | undefined; maxUsdMonth?: number | undefined; timeoutMin: number };
  data: { allowedLinks: string[] };
  andon: string[];
  /** Card body: the agent's system prompt. */
  prompt: string;
  file: string;
}

export type LedgerStatus = 'queued' | 'running' | 'answered' | 'andon' | 'failed' | 'refused' | 'delegated';
export type LedgerRefusal = 'budget' | 'injection' | 'paused' | 'ambiguous';

export interface LedgerEntry {
  _id: string;
  agentId: string;
  level: AgentLevel;
  origin: { provider: 'discord'; channelId: string; messageId: string; threadId?: string | undefined; url: string };
  authorId: string;
  /** `repo:<name>` token of the request, when given. */
  repo?: string | undefined;
  titleMasked: string;
  requestMasked: string;
  status: LedgerStatus;
  refusal?: LedgerRefusal | undefined;
  model: string;
  tools: string[];
  denied: string[];
  costUsd: number;
  durationMs: number;
  turns: number;
  outputHash: string;
  replyIds: string[];
  feedback: 'up' | 'down' | null;
  andonReason?: string | undefined;
  error?: string | undefined;
  maskedCount: number;
  createdAt: Date;
  startedAt?: Date | undefined;
  endedAt?: Date | undefined;
  /** Work handed to the deck's agents; the office watches it and reports back in the thread. */
  delegation?: LedgerDelegation | undefined;
}

export interface LedgerDelegation {
  executor: 'task' | 'review' | 'docs' | 'runbook';
  requestId?: string | undefined;
  runId?: string | undefined;
  /** State keys already posted in the thread (dedupe): 'needs_input:0', 'awaiting_approval', 'ready', 'pr_opened', 'failed'... */
  posted: string[];
  /** The office message whose owner reaction triggers an action (✅/🗑️ on the plan, 🚀 on the finished work). */
  action?: { kind: 'approve' | 'open_pr'; messageId: string } | undefined;
  /** Actions already applied or started, `<act>:<runId>`, recorded BEFORE the effect (idempotence); also `ambiguous:*` notices. */
  acted?: string[] | undefined;
  /** Owner replies in the thread (masked), sent as notes with the plan approval. */
  notes?: string[] | undefined;
  /** Epoch ms up to which the thread replies were read. */
  threadReadMs?: number | undefined;
  /** After this the entry stops being watched (createdAt + 7 days). */
  watchUntil: Date;
}

export interface AuditEvent {
  _id?: string;
  at: Date;
  agentId: string;
  ledgerId?: string | undefined;
  kind: string;
  actor: 'owner' | 'agent' | 'system';
  /** Masked, up to 500 characters. */
  detail: string;
}

export interface NeedsItem {
  _id: string;
  kind: 'andon' | 'budget' | 'proposal';
  agentId: string;
  ledgerId: string;
  title: string;
  detail: string;
  link: string;
  status: 'open' | 'done' | 'dismissed';
  resolution?: string | undefined;
  createdAt: Date;
  resolvedAt?: Date | undefined;
}
