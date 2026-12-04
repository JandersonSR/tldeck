// Flow health: WIP per person and PRs waiting longer than usual (process signals, not a ranking).
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface FlowThreshold { hours: number; samples: number; fallback: boolean }
export interface FlowHealth {
  wipLimit: number | null;
  overLimit: Array<{ person: string; open: number }>;
  stale: Array<{ url: string; title: string; status: string; waitingHours: number; thresholdHours: number }>;
  thresholds: Record<'review_queue' | 're_review' | 'waiting_approves', FlowThreshold>;
}

export const useFlow = () => useQuery({
  queryKey: ['flow'],
  queryFn: () => api.get<FlowHealth>('/api/flow'),
  refetchInterval: 5 * 60_000,
});
