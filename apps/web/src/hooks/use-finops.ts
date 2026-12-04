// FinOps: AI cost from the deck and read-only cloud billing.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type AvailState = 'ok' | 'unavailable' | 'error';
export interface CostLine { scope: 'ai' | 'cloud'; source: string; month: string; amount: number | null; currency: string; kind: 'mtd' | 'invoice' | 'manual' | 'ledger'; state: AvailState; hint?: string }
export interface CostSummary {
  month: string;
  ai: { usd: number; projectedUsd: number; budgetUsd: number | null; pct: number | null; byKind: Record<'review' | 'task' | 'eval' | 'office', number> };
  cloud: { amount: number | null; currency: string; projected: number | null; budget: number | null; pct: number | null; lines: CostLine[]; notSummed: CostLine[] };
  trend: Array<{ month: string; aiUsd: number; cloud: number | null }>;
}
export type FinOpsView = CostSummary & { lastRefresh?: string; cloudBilling: boolean };

export const useFinops = () => useQuery({ queryKey: ['finops'], queryFn: () => api.get<FinOpsView>('/api/finops'), refetchInterval: 10 * 60_000 });
export function useRefreshFinops() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<FinOpsView>('/api/finops/refresh', {}),
    onSuccess: d => { qc.setQueryData(['finops'], d); void qc.invalidateQueries({ queryKey: ['attention'] }); },
  });
}
