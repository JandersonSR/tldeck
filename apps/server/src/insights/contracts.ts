// Shared contracts of the process-signal features (risk, merge, trace, report, flow, CI, SLO).
// Types only: each feature owns its logic; the attention route and the report read these shapes.
import type { FastifyBaseLogger } from 'fastify';

/** Masker used before free text is stored or returned. */
export type Mask = (s: string) => { text: string; total: number };
export type Log = Pick<FastifyBaseLogger, 'warn' | 'error'>;

export type RiskLevel = 'low' | 'medium' | 'high';
export type RiskRoute = 'peer_ai' | 'owner';
export interface RiskFactor {
  id: 'size' | 'files' | 'hot_files' | 'incident_files' | 'prod_base' | 'critical_path' | 'feats' | 'new_author';
  points: number;
  detail: Record<string, string | number>;
}
export interface PrRiskDoc {
  url: string; repo: string; number: number; title: string; headSha: string; base: string; author?: string;
  files: string[]; additions: number; deletions: number; changedFiles: number;
  score: number; level: RiskLevel; route: RiskRoute; factors: RiskFactor[];
  computedAt: Date; mergedAt?: Date | null;
}
export interface AttentionItem {
  id: string;
  kind: 'wip_exceeded' | 'pr_stale' | 'merge_ready' | 'ci_failing' | 'ci_flaky' | 'slo_burn' | 'slo_exhausted' | 'risk_owner_review';
  tone: 'danger' | 'warning';
  vars: Record<string, string | number>;
  to: 'deploy' | 'metrics' | 'trace' | 'report';
  url?: string;
}
export interface RiskSummary { open: number; high: number; items: Array<Pick<PrRiskDoc, 'url' | 'title' | 'repo' | 'level' | 'score'>> }
export interface FlowHealthSummary {
  wipLimit: number | null;
  overLimit: Array<{ person: string; open: number }>;
  stale: Array<{ url: string; title: string; status: string; waitingHours: number; thresholdHours: number }>;
}
export interface CiSummary {
  configured: boolean; workflows: number; failureRate: number | null; flakyRuns: number; p85DurationMs: number | null;
  worst: Array<{ repo: string; workflow: string; failureRate: number }>;
}
export interface SloSummary {
  configured: boolean;
  items: Array<{ id: string; name: string; objective: number; consumed: number | null; burnRate: number | null; freeze: boolean }>;
}
export interface AttentionSource { attention(): Promise<AttentionItem[]> }
