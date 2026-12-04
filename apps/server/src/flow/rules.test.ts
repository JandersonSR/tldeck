import { describe, expect, it } from 'vitest';
import { staleThresholds, stalePrs, wipOver, type HistoryEntry, type WipPr } from './rules.js';

const NOW = Date.parse('2026-06-10T12:00:00Z');
const H = 3_600_000;
const pr = (author: string, o: Partial<WipPr> = {}): WipPr => ({ author, owner: 'x', state: 'open', status: 'review_queue', ...o });
const stay = (hours: number, status: HistoryEntry['status'] = 'review_queue', agoH = 24): HistoryEntry => ({
  status, enteredAt: new Date(NOW - (agoH + hours) * H), leftAt: new Date(NOW - agoH * H),
});

describe('wipOver', () => {
  it('is off without a limit', () => {
    expect(wipOver([pr('a'), pr('a'), pr('a')], undefined)).toEqual([]);
    expect(wipOver([pr('a'), pr('a')], 0)).toEqual([]);
  });
  it('lists only who passes the limit, alphabetically', () => {
    const prs = [pr('zoe'), pr('zoe'), pr('zoe'), pr('ana'), pr('ana'), pr('ana'), pr('ana'), pr('bob'), pr('bob')];
    expect(wipOver(prs, 2)).toEqual([{ person: 'ana', open: 4 }, { person: 'zoe', open: 3 }]);
  });
  it('ignores drafts, closed and done PRs; falls back to the owner', () => {
    const prs = [pr('a', { isDraft: true }), pr('a', { state: 'merged' }), pr('a', { status: 'merged' }), pr('', { owner: 'own' }), pr('', { owner: 'own' })];
    expect(wipOver(prs, 1)).toEqual([{ person: 'own', open: 2 }]);
  });
});

describe('staleThresholds', () => {
  it('uses the fallback with few samples', () => {
    const th = staleThresholds([stay(5), stay(6)], 85, 10, 48, NOW);
    expect(th.review_queue).toEqual({ hours: 48, samples: 2, fallback: true });
    expect(th.re_review.samples).toBe(0);
  });
  it('uses the percentile with enough samples', () => {
    const hist = Array.from({ length: 20 }, (_, i) => stay(i + 1));
    const th = staleThresholds(hist, 85, 10, 48, NOW);
    expect(th.review_queue).toEqual({ hours: 17, samples: 20, fallback: false });
  });
  it('ignores open stays and those older than 90 days', () => {
    const hist = [
      ...Array.from({ length: 10 }, () => stay(3)), stay(500, 'review_queue', 100 * 24),
      { status: 'review_queue' as const, enteredAt: new Date(NOW - 99 * H), leftAt: null },
    ];
    expect(staleThresholds(hist, 85, 10, 48, NOW).review_queue.samples).toBe(10);
  });
});

describe('stalePrs', () => {
  const th = staleThresholds([], 85, 10, 48, NOW);
  it('flags only PRs past the threshold, longest first', () => {
    const open = [
      { url: 'a', title: 'A', status: 'review_queue' as const, enteredAt: new Date(NOW - 50 * H) },
      { url: 'b', title: 'B', status: 're_review' as const, enteredAt: new Date(NOW - 100 * H) },
      { url: 'c', title: 'C', status: 'review_queue' as const, enteredAt: new Date(NOW - 10 * H) },
      { url: 'd', title: 'D', status: 'rcs' as const, enteredAt: new Date(NOW - 500 * H) },
    ];
    expect(stalePrs(open, th, NOW).map(s => [s.url, s.waitingHours, s.thresholdHours])).toEqual([['b', 100, 48], ['a', 50, 48]]);
  });
});
