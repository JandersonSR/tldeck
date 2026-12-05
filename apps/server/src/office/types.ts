// Shared types of the office (agents with a role, budget and ledger; only the owner commands them).
export type { OfficeAnswer } from './output.js';

export type AgentLevel = 'intern' | 'junior' | 'senior';

/** Masks personal data and secrets; the office only needs the resulting text. */
export type MaskFn = (s: string) => { text: string };

export interface AgentCard {
  id: string;
  name: string;
  role: string;
  persona: { avatar?: string | undefined; tone?: string | undefined };
  level: AgentLevel;
  goal: string;
  /** Work areas (e.g. `billing`): agents sharing one never run at the same time. Empty = no lock. */
  areas: string[];
  triggers: {
    channels: string[]; mention: boolean;
    /** Cron schedules (team time zone); each run asks `request`. Off when empty. */
    schedules: Array<{ cron: string; request: string }>;
    /** Deck or webhook events that start a run; each asks `request` with the masked payload as untrusted data. */
    events: Array<{ event: string; request: string }>;
  };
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

export type LedgerStatus = 'queued' | 'running' | 'answered' | 'andon' | 'failed' | 'refused';
export type LedgerTriggerKind = 'chat' | 'followup' | 'schedule' | 'event';
export type LedgerRefusal = 'budget' | 'injection' | 'paused' | 'ambiguous';

export interface LedgerEntry {
  _id: string;
  agentId: string;
  level: AgentLevel;
  origin: { provider: 'discord' | 'schedule' | 'event' | 'webhook'; channelId: string; messageId: string; threadId?: string | undefined; url: string };
  authorId: string;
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
  /** Failed or interrupted tries so far (graceful stops and usage limits do not count). */
  attempts: number;
  /** Lower runs first: 0 owner request, 1 follow-up, 2 event, 3 schedule. */
  priority: number;
  /** Retry backoff or usage-limit wait: the entry is not picked before this moment. */
  notBefore?: Date | undefined;
  /** While running, renewed every 30 s; an expired lease means the process died. */
  leaseUntil?: Date | undefined;
  /** Masked messages the request quoted (replies). */
  quoted?: Array<{ author?: string | undefined; text: string }> | undefined;
  parentId?: string | undefined;
  sessionId?: string | undefined;
  resumeSessionId?: string | undefined;
  trigger?: { kind: LedgerTriggerKind; ref?: string | undefined } | undefined;
  createdAt: Date;
  startedAt?: Date | undefined;
  endedAt?: Date | undefined;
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
  kind: 'andon' | 'budget' | 'proposal' | 'limit';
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
