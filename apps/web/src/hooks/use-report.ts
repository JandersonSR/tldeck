// Weekly report and kaizen proposals.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type KaizenKind = 'flow_bottleneck' | 'review_finding' | 'recurring_incident';
export type FollowUpVerdict = 'improved' | 'worse' | 'same' | 'unknown';
export interface KaizenProposal {
  id: string; kind: KaizenKind; key: string; metric: string; baseline: number | null; unit: 'ms' | 'ratio' | 'count';
  evidence: number; vars: Record<string, string | number>;
}
export interface DoraBrief {
  deploys: number; leadMedianMs: number | null; changeFailureRate: number | null; failures: number;
  restoreMedianMs: number | null; incidentsResolved: number;
}
export interface IncidentBrief { id: string; title: string; severity: string; status: string; startedAt: string; resolvedAt?: string; postmortem: string }
export interface DecisionBrief { id: string; title: string; status: string; owner?: string; decideBy?: string; overdue: boolean }
export interface FollowUp {
  decisionId: string; title: string; week: string; proposalId: string; metric: string;
  baseline: number | null; current: number | null; unit: 'ms' | 'ratio' | 'count'; verdict: FollowUpVerdict;
}
export interface LearningTheme {
  theme: string; score: number; evidence: { findings: number; incidents: number; lessons: number };
  trend: 'up' | 'down' | 'same' | 'new'; examples: string[]; topics: string[];
}
export interface LearningSummary { windowDays: number; themes: LearningTheme[] }
export interface WeeklyReport {
  week: string; weekEnd: string; generatedAt: string;
  deliveries: Array<{ key: string; title: string; deployDate: string }>;
  dora: { current: DoraBrief; previous: DoraBrief };
  signals: {
    risk: { open: number; high: number; items: Array<{ url: string; title: string; repo: string; level: 'low' | 'medium' | 'high'; score: number }> };
    flow: { wipLimit: number | null; overLimit: Array<{ person: string; open: number }>; stale: Array<{ url: string; title: string; status: string; waitingHours: number; thresholdHours: number }> };
    ci: { configured: boolean; workflows: number; failureRate: number | null; flakyRuns: number; p85DurationMs: number | null; worst: Array<{ repo: string; workflow: string; failureRate: number }> };
    slo: { configured: boolean; items: Array<{ id: string; name: string; objective: number; consumed: number | null; burnRate: number | null; freeze: boolean }> };
  };
  incidents: { opened: IncidentBrief[]; resolved: IncidentBrief[]; open: IncidentBrief[] };
  decisions: { alerts: { open: number; overdue: number; stale: number; dueSoon: number }; open: DecisionBrief[] };
  proposals: KaizenProposal[];
  followups: FollowUp[];
  learning?: LearningSummary;
}

export const useWeeklyReport = (week: string | undefined) => useQuery({
  queryKey: ['report', week ?? 'current'],
  queryFn: () => api.get<WeeklyReport>(`/api/report/weekly${week ? `?week=${week}` : ''}`),
});

/** Markdown of the week, fetched on demand (copy and download). */
export const fetchWeeklyMarkdown = (week: string, lang: string) =>
  api.get<string>(`/api/report/weekly.md?week=${week}&lang=${encodeURIComponent(lang)}`);

export function useAdoptProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; week: string; owner: string; decideBy: string }) =>
      api.post<{ id: string }>(`/api/report/kaizen/${v.id}/adopt`, { owner: v.owner, decideBy: v.decideBy, week: v.week }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['decisions'] }); void qc.invalidateQueries({ queryKey: ['report'] }); },
  });
}
