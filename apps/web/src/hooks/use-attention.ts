// What needs attention from the process signals (WIP, stale PRs, CI, SLOs, risk, merge-ready PRs).
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type AttentionKind = 'wip_exceeded' | 'pr_stale' | 'merge_ready' | 'ci_failing' | 'ci_flaky' | 'slo_burn' | 'slo_exhausted' | 'risk_owner_review'
  | 'deps_vulnerable' | 'secret_alerts' | 'budget_warn' | 'budget_exceeded' | 'catalog_invalid';
export interface AttentionItem {
  id: string; kind: AttentionKind; tone: 'danger' | 'warning';
  vars: Record<string, string | number>; to: 'deploy' | 'metrics' | 'trace' | 'report' | 'catalog' | 'office'; url?: string;
}

export const useAttention = () => useQuery({
  queryKey: ['attention'],
  queryFn: () => api.get<{ items: AttentionItem[] }>('/api/attention'),
  refetchInterval: 5 * 60_000,
});
