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
  triggers: { channels: string[]; mention: boolean };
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
export type LedgerRefusal = 'budget' | 'injection' | 'paused' | 'ambiguous';

export interface LedgerEntry {
  _id: string;
  agentId: string;
  level: AgentLevel;
  origin: { provider: 'discord'; channelId: string; messageId: string; threadId?: string | undefined; url: string };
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
