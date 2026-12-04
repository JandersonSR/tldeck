// Learning themes (grouped by theme, never by person).
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { LearningSummary } from '@/hooks/use-report';

export const useLearning = (days: number) => useQuery({
  queryKey: ['learning', days],
  queryFn: () => api.get<LearningSummary>(`/api/learning?days=${days}`),
  refetchInterval: 10 * 60_000,
});
