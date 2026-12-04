// Traceability data: issue -> PR -> deploy -> incident -> decision (types mirror the server).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

export type TraceKind = 'issue' | 'pr' | 'deploy' | 'incident' | 'lesson' | 'action' | 'decision' | 'suspect';
export interface TraceEvent { at: string; kind: TraceKind; title: string; url?: string; id?: string; detail?: string }
export interface TraceIncident {
  id: string; title: string; severity: string; status: string; startedAt: string; services: string[];
  lessons?: string; postmortemUrl?: string; actions: Array<{ text: string; done: boolean; owner?: string; due?: string }>;
}
export interface TraceDecision { id: string; title: string; status: string; url?: string; at: string }
export interface TracePr { url: string; title: string; repo: string; state: string; base?: string; mergedAt?: string }
export type SuspectReason = 'production_base' | 'high_risk' | 'closest' | 'window';

export interface IssueTrace {
  found: boolean; ref: string;
  issue?: { key: string; title: string; reference?: string; deployDate?: string; status: string };
  prs: TracePr[];
  deploys: Array<{ at: string; title: string; version?: string; url?: string }>;
  incidents: TraceIncident[]; decisions: TraceDecision[]; timeline: TraceEvent[];
}
export interface TraceSuspect {
  url: string; title: string; repo: string; base?: string; mergedAt: string; hoursBefore: number;
  score: number | null; reason: SuspectReason; serviceMatch: boolean; confirmed: boolean;
}
export interface IncidentTrace {
  found: boolean;
  incident?: TraceIncident & { detectedAt?: string; resolvedAt?: string };
  infraSuspects: Array<{ title: string; at: string; version?: string }>;
  suspects: TraceSuspect[];
  causes: Array<{ url: string; title?: string; repo?: string; known: boolean }>;
  decisions: TraceDecision[]; timeline: TraceEvent[];
}
export interface AreaTrace { repo: string; area: string | null; incidents: number; prs: number; lastAt: string }
export interface AreasTrace { days: number; repo?: string; items: AreaTrace[] }

export const useIssueTrace = (ref: string) => useQuery({
  queryKey: ['trace', 'issue', ref],
  queryFn: () => api.get<IssueTrace>(`/api/trace/issue?ref=${encodeURIComponent(ref)}`),
  enabled: ref.length > 0,
});

export const useIncidentTrace = (id: string) => useQuery({
  queryKey: ['trace', 'incident', id],
  queryFn: () => api.get<IncidentTrace>(`/api/trace/incident/${id}`),
  enabled: id.length > 0,
  retry: false,
});

export const useAreas = (repo: string, days: number) => useQuery({
  queryKey: ['trace', 'areas', repo, days],
  queryFn: () => api.get<AreasTrace>(`/api/trace/areas?days=${days}${repo ? `&repo=${encodeURIComponent(repo)}` : ''}`),
});

/** "Mark as cause": adds the PR to the incident's causeChanges through the existing incident route. */
export function useMarkCause() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, causeChanges }: { id: string; causeChanges: string[] }) => api.patch(`/api/incidents/${id}`, { causeChanges }),
    onSuccess: () => {
      for (const key of ['trace', 'incidents', 'dora', 'staff-alerts']) void qc.invalidateQueries({ queryKey: [key] });
      toast.success(t('Marked as cause'));
    },
    onError: (e: Error) => toast.error(t('Could not save'), { description: e.message }),
  });
}
