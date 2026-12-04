import { describe, expect, it } from 'vitest';
import { aiByMonth, sumKinds } from './ai-cost.js';

describe('aiByMonth', () => {
  it('splits review, task, eval and office; ignores refused and queued', () => {
    const m = aiByMonth(
      [
        { kind: 'review', startedAt: '2026-12-02T10:00:00Z', usage: { costUsd: 1 } },
        { kind: 'task', startedAt: '2026-12-03T10:00:00Z', usage: { costUsd: 2 } },
        { kind: 'review', startedAt: '2026-12-03T10:00:00Z', evalCaseId: 'c1', usage: { costUsd: 4 } },
        { kind: 'review', startedAt: '2026-12-03T10:00:00Z' },
      ],
      [
        { createdAt: '2026-12-04T10:00:00Z', costUsd: 0.5, status: 'answered' },
        { createdAt: '2026-12-04T10:00:00Z', costUsd: 9, status: 'refused' },
        { createdAt: '2026-12-04T10:00:00Z', costUsd: 9, status: 'queued' },
      ],
      0,
    );
    expect(m.get('2026-12')).toEqual({ review: 1, task: 2, eval: 4, office: 0.5 });
    expect(sumKinds(m.get('2026-12'))).toBe(7.5);
  });

  it('month boundary uses the team time zone', () => {
    const m = aiByMonth([{ kind: 'review', startedAt: '2026-12-01T01:00:00Z', usage: { costUsd: 3 } }], [], -180);
    expect(m.get('2026-11')?.review).toBe(3);
    expect(m.has('2026-12')).toBe(false);
  });
});
