// Risk of open PRs (review routing). One query for the whole screen; badges look their PR up by URL.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type RiskLevel = 'low' | 'medium' | 'high';
export type RiskRoute = 'peer_ai' | 'owner';
export type RiskFactorId = 'size' | 'files' | 'hot_files' | 'incident_files' | 'prod_base' | 'critical_path' | 'feats' | 'new_author';
export interface RiskFactor { id: RiskFactorId; points: number; detail: Record<string, string | number> }
export interface PrRisk {
  url: string; repo: string; number: number; title: string; headSha: string; base: string; author?: string;
  changedFiles: number; additions: number; deletions: number;
  score: number; level: RiskLevel; route: RiskRoute; factors: RiskFactor[]; computedAt: string;
}

export const useRisk = () => {
  const q = useQuery({ queryKey: ['risk'], queryFn: () => api.get<{ items: PrRisk[] }>('/api/risk'), refetchInterval: 120_000, staleTime: 60_000 });
  const byUrl = useMemo(() => new Map((q.data?.items ?? []).map(r => [r.url, r] as const)), [q.data]);
  return { ...q, byUrl };
};
