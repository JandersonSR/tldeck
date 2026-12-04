// Dependency and secret-scanning health (GitHub, read-only counts).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type AvailState = 'ok' | 'unavailable' | 'error';
export interface DepsRepoHealth {
  repo: string; at: string;
  dependabot: { state: AvailState; reason?: string; counts: { critical: number; high: number; medium: number; low: number }; truncated: boolean; topPackages: Array<{ name: string; ecosystem: string; severity: string }> };
  secrets: { state: AvailState; reason?: string; open: number; truncated: boolean; oldestDays: number | null };
  freshness: { lastReleaseAt: string | null; daysSinceRelease: number | null; pushedAt: string | null; updatePrs: number; oldestUpdatePrDays: number | null };
}
export interface DepsView {
  summary: { configured: boolean; repos: number; critical: number; high: number; secretAlerts: number; unavailable: number };
  repos: DepsRepoHealth[]; lastRefresh?: string; errors: string[]; releaseStaleDays?: number;
}

export const useDeps = () => useQuery({ queryKey: ['deps'], queryFn: () => api.get<DepsView>('/api/deps'), refetchInterval: 5 * 60_000 });
export function useRefreshDeps() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ accepted: boolean }>('/api/deps/refresh', {}),
    onSuccess: () => {
      // The refresh runs in the background: re-read a few seconds later.
      setTimeout(() => { void qc.invalidateQueries({ queryKey: ['deps'] }); void qc.invalidateQueries({ queryKey: ['attention'] }); }, 4000);
    },
  });
}
