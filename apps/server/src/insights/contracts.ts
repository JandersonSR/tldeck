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
  kind: 'wip_exceeded' | 'pr_stale' | 'merge_ready' | 'ci_failing' | 'ci_flaky' | 'slo_burn' | 'slo_exhausted' | 'risk_owner_review'
    | 'deps_vulnerable' | 'secret_alerts' | 'budget_warn' | 'budget_exceeded' | 'catalog_invalid';
  tone: 'danger' | 'warning';
  vars: Record<string, string | number>;
  to: 'deploy' | 'metrics' | 'trace' | 'report' | 'catalog' | 'office';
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
  items: Array<{ id: string; name: string; objective: number; consumed: number | null; burnRate: number | null; freeze: boolean; service?: string | undefined }>;
}
export interface AttentionSource { attention(): Promise<AttentionItem[]> }

// ---------- R3: catalog, dependency health, FinOps, learning themes ----------
/** Team/role that owns a service; never a person. */
export interface CatalogOwner { team: string; role?: string; contact?: string }
export interface CatalogService { id: string; name: string; repos: string[]; owner: CatalogOwner; runbook?: string; tier: 1 | 2 | 3 | 4; dependsOn: string[]; aliases: string[]; slos: string[] }
export interface CatalogSummary { configured: boolean; error?: string; services: number; repos: number; warnings: string[] }
export interface ServiceDirectory {
  serviceRepos(): Array<{ service: string; repos: string[] }>;
  lookup(name: string): CatalogService | undefined;
  repos(): string[];
}
export type AvailState = 'ok' | 'unavailable' | 'error';
export interface DepsRepoHealth {
  repo: string; at: string;
  dependabot: { state: AvailState; reason?: string; counts: { critical: number; high: number; medium: number; low: number }; truncated: boolean; topPackages: Array<{ name: string; ecosystem: string; severity: string }> };
  secrets: { state: AvailState; reason?: string; open: number; truncated: boolean; oldestDays: number | null };
  freshness: { lastReleaseAt: string | null; daysSinceRelease: number | null; pushedAt: string | null; updatePrs: number; oldestUpdatePrDays: number | null };
}
export interface DepsSummary { configured: boolean; repos: number; critical: number; high: number; secretAlerts: number; unavailable: number }
export interface CostLine { scope: 'ai' | 'cloud'; source: string; month: string; amount: number | null; currency: string; kind: 'mtd' | 'invoice' | 'manual' | 'ledger'; state: AvailState; hint?: string }
export interface CostSummary {
  month: string;
  ai: { usd: number; projectedUsd: number; budgetUsd: number | null; pct: number | null; byKind: Record<'review' | 'task' | 'eval' | 'office', number> };
  cloud: { amount: number | null; currency: string; projected: number | null; budget: number | null; pct: number | null; lines: CostLine[]; notSummed: CostLine[] };
  trend: Array<{ month: string; aiUsd: number; cloud: number | null }>;
}
export type LearningThemeId = 'security' | 'tests' | 'error-handling' | 'validation' | 'performance' | 'observability' | 'deploy-release' | 'config-infra' | 'data-migrations' | 'dependencies' | 'naming' | 'other';
export interface LearningTheme { theme: LearningThemeId; score: number; evidence: { findings: number; incidents: number; lessons: number }; trend: 'up' | 'down' | 'same' | 'new'; examples: string[]; topics: string[] }
export interface LearningSummary { windowDays: number; themes: LearningTheme[] }
