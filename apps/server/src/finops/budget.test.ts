import { describe, expect, it } from 'vitest';
import type { CostLine } from '../insights/contracts.js';
import { crossed, lastMonths, monthKey, project, totals } from './budget.js';

const line = (amount: number | null, currency: string, state: CostLine['state'] = 'ok'): CostLine =>
  ({ scope: 'cloud', source: 's', month: '2026-12', amount, currency, kind: 'mtd', state });

describe('budget', () => {
  it('month boundary follows the team time zone', () => {
    const t = Date.UTC(2026, 11, 1, 1, 0); // 01:00 UTC on Dec 1st = Nov 30th in UTC-3
    expect(monthKey(t, 0)).toBe('2026-12');
    expect(monthKey(t, -180)).toBe('2026-11');
  });

  it('lists the last 6 months, oldest first, across a year change', () => {
    expect(lastMonths(Date.UTC(2026, 1, 10), 0, 6)).toEqual(['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('projects month to date over the days elapsed', () => {
    const t = Date.UTC(2026, 11, 11); // 10 days elapsed of 31
    expect(project(100, t, 0)).toBeCloseTo(310, 5);
    expect(project(0, t, 0)).toBe(0);
  });

  it('crossed returns only new thresholds', () => {
    expect(crossed(85, [80, 100], [])).toEqual([80]);
    expect(crossed(120, [80, 100], [80])).toEqual([100]);
    expect(crossed(120, [80, 100], [80, 100])).toEqual([]);
    expect(crossed(null, [80], [])).toEqual([]);
  });

  it('totals sums only the configured currency', () => {
    const r = totals([line(10, 'USD'), line(5, 'USD'), line(7, 'BRL'), line(null, 'USD', 'unavailable')], 'USD');
    expect(r.amount).toBe(15);
    expect(r.notSummed).toHaveLength(1);
    expect(totals([line(null, 'USD', 'error')], 'USD').amount).toBeNull();
  });
});
