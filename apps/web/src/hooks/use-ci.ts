// CI health (GitHub Actions, read-only).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface CiWorkflowRow {
  repo: string; workflowId: number; workflow: string; runs: number;
  p50DurationMs: number | null; p85DurationMs: number | null; p50QueueMs: number | null; p85QueueMs: number | null;
  failureRate: number | null; flakyRuns: number; queued: number;
}
export interface CiView {
  configured: boolean; workflows: number; failureRate: number | null; flakyRuns: number; p85DurationMs: number | null;
  worst: Array<{ repo: string; workflow: string; failureRate: number }>;
  repos: string[]; workflowStats: CiWorkflowRow[]; lastRefresh?: string; errors: string[];
}

export const useCi = () => useQuery({ queryKey: ['ci'], queryFn: () => api.get<CiView>('/api/ci'), refetchInterval: 5 * 60_000 });
export function useRefreshCi() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api.post<CiView>('/api/ci/refresh', {}), onSuccess: d => { qc.setQueryData(['ci'], d); void qc.invalidateQueries({ queryKey: ['attention'] }); } });
}
