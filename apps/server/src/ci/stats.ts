// Pure CI statistics per workflow (process metrics; never per person).
import { quantile } from '../domain/quantile.js';
import type { CiRun } from './github-actions.js';

export interface WorkflowStats {
  workflowId: number; workflow: string; runs: number;
  p50DurationMs: number | null; p85DurationMs: number | null;
  p50QueueMs: number | null; p85QueueMs: number | null;
  failureRate: number | null; flakyRuns: number; queued: number;
}

const ms = (a: string | null | undefined, b: string | null | undefined): number | null => {
  if (!a || !b) return null;
  const d = Date.parse(b) - Date.parse(a);
  return Number.isFinite(d) && d >= 0 ? d : null;
};

export function workflowStats(runs: CiRun[]): WorkflowStats[] {
  const groups = new Map<number, CiRun[]>();
  for (const r of runs) groups.set(r.workflow_id, [...(groups.get(r.workflow_id) ?? []), r]);
  return [...groups.entries()].map(([workflowId, rs]) => {
    const durations: number[] = [];
    const queues: number[] = [];
    let ok = 0, bad = 0, flakyRuns = 0, queued = 0;
    for (const r of rs) {
      if (r.status === 'queued' || r.status === 'waiting') queued++;
      const q = ms(r.created_at, r.run_started_at);
      if (q !== null) queues.push(q);
      if (r.status === 'completed') {
        const d = ms(r.run_started_at, r.updated_at);
        if (d !== null) durations.push(d);
      }
      if (r.conclusion === 'success') { ok++; if ((r.run_attempt ?? 1) > 1) flakyRuns++; }
      else if (r.conclusion === 'failure') bad++;
    }
    return {
      workflowId, workflow: rs.find(r => r.name)?.name ?? String(workflowId), runs: rs.length,
      p50DurationMs: quantile(durations, 0.5), p85DurationMs: quantile(durations, 0.85),
      p50QueueMs: quantile(queues, 0.5), p85QueueMs: quantile(queues, 0.85),
      failureRate: ok + bad ? bad / (ok + bad) : null, flakyRuns, queued,
    };
  });
}
