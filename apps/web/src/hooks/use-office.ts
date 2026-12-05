// Agent office: agents with a role and budget, the ledger of what they did and the "needs you" items.
// The server is the source of truth (see routes/office.ts); the mutations only act on the owner's behalf.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

export type OfficeLevel = 'intern' | 'junior' | 'senior';
export type OfficeState = 'on' | 'off' | 'error';
export type LedgerStatus = 'queued' | 'running' | 'answered' | 'andon' | 'failed' | 'refused';
export type NeedKind = 'andon' | 'budget' | 'proposal' | 'limit';

export interface AgentView {
  id: string; name: string; role: string; level: OfficeLevel; paused: boolean; channels: string[];
  runsToday: number; maxRunsDay: number; usdMonth: number; maxUsdMonth: number;
  /** Share of thumbs-up among judged answers (0..1); null while nothing was judged. */
  precision: number | null; judged: number;
  /** Share of runs that raised the andon cord (0..1); null without runs. */
  andonRate: number | null; lastRunAt?: string;
}
export interface OfficeAgents { enabled: boolean; state: OfficeState; reason?: string; agents: AgentView[]; errors: Array<{ file?: string; error: string }> }
export interface LedgerItem {
  _id: string; agentId: string; level: OfficeLevel; titleMasked: string; requestMasked?: string; status: LedgerStatus;
  refusal?: 'budget' | 'injection' | 'paused' | 'ambiguous'; model?: string; costUsd: number; durationMs: number;
  feedback: 'up' | 'down' | null; andonReason?: string; error?: string; origin?: { url?: string }; createdAt: string; endedAt?: string;
}
export interface NeedItem {
  _id: string; kind: NeedKind; agentId: string; ledgerId?: string; title: string; detail?: string; link?: string;
  status: 'open' | 'done' | 'dismissed'; resolution?: string; createdAt: string; resolvedAt?: string;
}

export interface OfficeQueue {
  counts: Record<LedgerStatus, number>;
  running: Array<{ agentId: string; title: string; startedAt?: string }>;
  pausedAll: boolean;
  /** Epoch ms until which a usage limit blocks new runs. */
  resumeAt?: number;
  concurrency: number;
}

export const useOfficeQueue = () => useQuery({
  queryKey: ['office', 'queue'], queryFn: () => api.get<OfficeQueue>('/api/office/queue'), refetchInterval: 10_000,
});

export function usePauseAll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (paused: boolean) => api.post<unknown>('/api/office/pause-all', { paused }),
    onSuccess: (_d, paused) => { void qc.invalidateQueries({ queryKey: ['office'] }); toast.success(paused ? t('Office paused') : t('Office resumed')); },
    onError: e => toast.error((e as Error).message),
  });
}

export const useOfficeAgents = () => useQuery({
  queryKey: ['office', 'agents'], queryFn: () => api.get<OfficeAgents>('/api/office/agents'), refetchInterval: 30_000,
});
export const useOfficeLedger = (limit = 100, agentId?: string) => useQuery({
  queryKey: ['office', 'ledger', limit, agentId ?? null],
  queryFn: () => api.get<{ items: LedgerItem[] }>(`/api/office/ledger?limit=${limit}${agentId ? `&agentId=${encodeURIComponent(agentId)}` : ''}`),
  refetchInterval: 30_000,
});
export const useOfficeNeeds = (status: 'open' | 'resolved' = 'open') => useQuery({
  queryKey: ['office', 'needs', status], queryFn: () => api.get<{ items: NeedItem[] }>(`/api/office/needs-you?status=${status}`), refetchInterval: 30_000,
});

export function usePauseAgent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; paused: boolean }) => api.post<unknown>(`/api/office/agents/${encodeURIComponent(v.id)}/pause`, { paused: v.paused }),
    onSuccess: (_d, v) => { void qc.invalidateQueries({ queryKey: ['office'] }); toast.success(v.paused ? t('Agent paused') : t('Agent resumed')); },
    onError: e => toast.error((e as Error).message),
  });
}
export function useResolveNeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; resolution: 'done' | 'dismissed' }) => api.post<unknown>(`/api/office/needs-you/${encodeURIComponent(v.id)}/resolve`, { resolution: v.resolution }),
    onSuccess: (_d, v) => { void qc.invalidateQueries({ queryKey: ['office'] }); toast.success(v.resolution === 'done' ? t('Item resolved') : t('Item dismissed')); },
    onError: e => toast.error((e as Error).message),
  });
}
