import { describe, expect, it } from 'vitest';
import type { CiRun } from './github-actions.js';
import { workflowStats } from './stats.js';

const run = (o: Partial<CiRun> & { id: number }): CiRun => ({
  name: 'build', workflow_id: 1, status: 'completed', conclusion: 'success', run_attempt: 1,
  created_at: '2026-11-01T10:00:00Z', run_started_at: '2026-11-01T10:00:10Z', updated_at: '2026-11-01T10:01:10Z', head_branch: 'main', ...o,
});

describe('workflowStats', () => {
  it('computes failure rate, flaky reruns, queue and duration', () => {
    const [s] = workflowStats([
      run({ id: 1 }), run({ id: 2 }), run({ id: 3, conclusion: 'failure' }),
      run({ id: 4, run_attempt: 2 }), run({ id: 5, conclusion: 'cancelled' }),
      run({ id: 6, status: 'queued', conclusion: null, run_started_at: null, updated_at: null }),
    ]);
    expect(s!.failureRate).toBeCloseTo(1 / 4);
    expect(s!.flakyRuns).toBe(1);
    expect(s!.queued).toBe(1);
    expect(s!.p50DurationMs).toBe(60_000);
    expect(s!.p85QueueMs).toBe(10_000);
  });

  it('has a null failure rate without success/failure and separates workflows', () => {
    const r = workflowStats([run({ id: 1, conclusion: 'cancelled' }), run({ id: 2, workflow_id: 2, name: 'lint' })]);
    expect(r).toHaveLength(2);
    expect(r.find(x => x.workflowId === 1)!.failureRate).toBeNull();
    expect(r.find(x => x.workflowId === 2)!.workflow).toBe('lint');
  });
});
