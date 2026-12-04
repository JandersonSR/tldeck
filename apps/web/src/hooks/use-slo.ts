// SLOs and error budget (read-only).
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface SloItem {
  id: string; name: string; objective: number; service?: string;
  /** Fraction of the error budget used (1 = exhausted); null = not measured. */
  consumed: number | null; burnRate: number | null; freeze: boolean;
  windowDays: number; source: 'prometheus' | 'incidents' | 'infra'; badRatio: number | null; error?: string;
  incidents: Array<{ id: string; title: string; severity: string }>;
}
export interface SloSummary { configured: boolean; items: SloItem[]; freezeAt: number; error?: string; generatedAt: string }

export const useSlo = () => useQuery({
  queryKey: ['slo'],
  queryFn: () => api.get<SloSummary>('/api/slo'),
  refetchInterval: 5 * 60_000,
});
