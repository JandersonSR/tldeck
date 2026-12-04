// Phone approvals status (read-only): owner reactions on a private channel. The actions happen in the chat, not here.
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface ApprovalsStatus {
  enabled: boolean; state: 'on' | 'off' | 'error'; reason?: string; pending: number;
  recent: Array<{ kind: string; status: string; action?: string; createdAt: string }>;
}

export const useApprovals = () => useQuery({ queryKey: ['approvals'], queryFn: () => api.get<ApprovalsStatus>('/api/approvals'), refetchInterval: 30_000 });
