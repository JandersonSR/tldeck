import { describe, expect, it } from 'vitest';
import { suspectPrs, type SuspectPrInput } from './suspects.js';

const T0 = '2026-03-10T12:00:00.000Z';
const hoursBefore = (h: number) => new Date(Date.parse(T0) - h * 3_600_000).toISOString();
const pr = (n: number, h: number, extra: Partial<SuspectPrInput> = {}): SuspectPrInput =>
  ({ url: `https://github.com/org/api/pull/${n}`, title: `PR ${n}`, base: 'main', mergedAt: hoursBefore(h), ...extra });
const opts = { hours: 48, serviceRepos: [] as Array<{ service: string; repos: string[] }>, prodBranches: [] as string[] };

describe('suspectPrs', () => {
  it('keeps only PRs merged inside [start - hours, start]', () => {
    const r = suspectPrs({ startedAt: T0 }, [pr(1, 2), pr(2, 49), pr(3, -1), pr(4, 47), { ...pr(5, 1), mergedAt: null }], opts);
    expect(r.map(s => s.url.split('/').pop())).toEqual(['1', '4']);
  });

  it('orders production base first, then proximity, then score', () => {
    const r = suspectPrs({ startedAt: T0 }, [
      pr(1, 1), pr(2, 5, { base: 'production-api' }), pr(3, 3), pr(9, 3),
    ], { ...opts, risk: new Map([['https://github.com/org/api/pull/9', 8], ['https://github.com/org/api/pull/3', 2]]) });
    expect(r.map(s => s.url.split('/').pop())).toEqual(['2', '1', '9', '3']);
    expect(r[0]!.reason).toBe('production_base');
    expect(r[1]!.reason).toBe('closest');
    expect(r[2]!.reason).toBe('high_risk');
    expect(r[3]!.reason).toBe('window');
  });

  it('filters by repo when the incident services are mapped', () => {
    const other = pr(7, 2, { url: 'https://github.com/org/web/pull/7' });
    const o = { ...opts, serviceRepos: [{ service: 'Payments', repos: ['org/api'] }] };
    expect(suspectPrs({ startedAt: T0, services: ['payments'] }, [pr(1, 2), other], o).map(s => s.repo)).toEqual(['org/api']);
    // unmapped service: no filter
    expect(suspectPrs({ startedAt: T0, services: ['other'] }, [pr(1, 2), other], o)).toHaveLength(2);
  });

  it('returns at most 5 and ignores duplicates', () => {
    const many = Array.from({ length: 8 }, (_, i) => pr(i + 1, i + 1));
    expect(suspectPrs({ startedAt: T0 }, [...many, many[0]!], opts)).toHaveLength(5);
  });

  it('survives an invalid start date', () => {
    expect(suspectPrs({ startedAt: 'nope' }, [pr(1, 1)], opts)).toEqual([]);
  });
});
