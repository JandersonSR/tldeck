// Authorize merge: candidates, the live check (hands out a single-use token) and the merge itself.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type MergeReason = 'disabled' | 'not_open' | 'draft' | 'production_base' | 'checks_not_green' | 'not_approved'
  | 'not_mergeable' | 'method_not_allowed' | 'sha_mismatch' | 'token_permission';
export type MergeMethod = 'squash' | 'merge' | 'rebase';

export interface MergeCandidate { url: string; title: string; repo: string; number: number; base: string }
export interface MergeCheck {
  url: string; title: string; base: string; head: string; sha: string; method: MergeMethod | null;
  ready: boolean; reasons: MergeReason[]; checks: string | null;
  approval: 'approved' | 'changes_requested' | 'review_required' | 'none'; token?: string; expiresAt?: string;
}

export const useMergeCandidates = () => useQuery({
  queryKey: ['merge-candidates'],
  queryFn: () => api.get<{ items: MergeCandidate[] }>('/api/merge/candidates'),
  refetchInterval: 60_000,
  staleTime: 30_000,
});

export const useMergeCheck = () => useMutation({
  mutationFn: (url: string) => api.get<MergeCheck>(`/api/merge/check?url=${encodeURIComponent(url)}`),
});

export function useMerge(onDone: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { url: string; sha: string; method: MergeMethod; token: string }) => api.post<{ merged: true; sha: string }>('/api/merge', b),
    onSuccess: () => {
      for (const key of ['merge-candidates', 'attention', 'prs']) void qc.invalidateQueries({ queryKey: [key] });
      onDone();
    },
  });
}
