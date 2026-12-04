import { describe, expect, it } from 'vitest';
import { classifyFinding, followUpVerdict, kaizenProposals, measureMetric, proposalText, type KaizenInput, type KzPr } from './kaizen.js';

const WEEK = '2026-11-23'; // Monday
const H = 3_600_000;
const at = (day: string, h = 12) => new Date(`${day}T${String(h).padStart(2, '0')}:00:00Z`);

const pr = (n: number, queueHours: number): KzPr => ({
  url: `https://github.com/o/r/pull/${n}`, state: 'merged', mergedAt: at('2026-11-25'),
  statusHistory: [
    { status: 'review_queue', enteredAt: new Date(at('2026-11-23', 8).getTime()), leftAt: new Date(at('2026-11-23', 8).getTime() + queueHours * H) },
    { status: 'merged', enteredAt: at('2026-11-25'), leftAt: null },
  ],
});

const base = (over: Partial<KaizenInput> = {}): KaizenInput => ({ week: WEEK, prs: [], runs: [], incidents: [], ...over });

describe('kaizenProposals', () => {
  it('is empty without data', () => {
    expect(kaizenProposals(base())).toEqual([]);
  });

  it('flow bottleneck: status with the most time, median per PR, needs 3 PRs', () => {
    expect(kaizenProposals(base({ prs: [pr(1, 10), pr(2, 20)] }))).toEqual([]);
    const [p] = kaizenProposals(base({ prs: [pr(1, 10), pr(2, 20), pr(3, 30)] }));
    expect(p).toMatchObject({ kind: 'flow_bottleneck', metric: 'flow:review_queue', baseline: 20 * H, unit: 'ms', evidence: 3 });
    expect(p!.id).toMatch(/^[0-9a-f]{40}$/);
    expect(kaizenProposals(base({ prs: [pr(1, 10), pr(2, 20), pr(3, 30)] }))[0]!.id).toBe(p!.id);
  });

  it('review finding: most recurrent category among accepted findings only', () => {
    const run = (titles: string[], dec: Array<'accepted' | 'rejected'>) => ({
      startedAt: at('2026-11-20'), findings: titles.map(title => ({ severity: 'medium', title })), decisions: dec,
    });
    const runs = [
      run(['Missing tests for parser', 'Add test coverage', 'No test for edge case', 'Unused import naming'], ['accepted', 'accepted', 'accepted', 'rejected']),
      run(['SQL injection risk'], ['rejected']),
    ];
    const p = kaizenProposals(base({ runs })).find(x => x.kind === 'review_finding');
    expect(p).toMatchObject({ metric: 'review:tests', baseline: 3, unit: 'count' });
  });

  it('recurring incident: fingerprint first, count >= 2 in 28 days', () => {
    const inc = (d: string, fp?: string) => ({ title: 'Disk full on db', startedAt: at(d), ...(fp ? { alertFingerprint: fp } : {}) });
    expect(kaizenProposals(base({ incidents: [inc('2026-11-10')] }))).toEqual([]);
    const [p] = kaizenProposals(base({ incidents: [inc('2026-11-02', 'fp1'), inc('2026-11-20', 'fp1'), inc('2026-11-21', 'other')] }));
    expect(p).toMatchObject({ kind: 'recurring_incident', baseline: 2, unit: 'count' });
    const old = kaizenProposals(base({ incidents: [inc('2026-09-01'), inc('2026-09-02')] }));
    expect(old).toEqual([]);
  });

  it('never more than 3', () => {
    expect(kaizenProposals(base()).length).toBeLessThanOrEqual(3);
  });
});

describe('measureMetric and follow-up', () => {
  it('measures the same metric again', () => {
    const input = base({ prs: [pr(1, 10), pr(2, 20), pr(3, 30)] });
    expect(measureMetric('flow:review_queue', input)).toBe(20 * H);
    expect(measureMetric('review:tests', input)).toBe(0);
    expect(measureMetric('weird', input)).toBeNull();
  });

  it('verdict with 10% tolerance', () => {
    expect(followUpVerdict(100, 105)).toBe('same');
    expect(followUpVerdict(100, 90)).toBe('same');
    expect(followUpVerdict(100, 70)).toBe('improved');
    expect(followUpVerdict(100, 130)).toBe('worse');
    expect(followUpVerdict(0, 0)).toBe('same');
    expect(followUpVerdict(0, 2)).toBe('worse');
    expect(followUpVerdict(null, 2)).toBe('unknown');
  });
});

describe('classifyFinding and proposalText', () => {
  it('classifies by keyword', () => {
    expect(classifyFinding('Hardcoded secret in config')).toBe('security');
    expect(classifyFinding('N+1 query')).toBe('performance');
    expect(classifyFinding('Something odd')).toBe('other');
  });

  it('writes the text in both languages', () => {
    const [p] = kaizenProposals(base({ prs: [pr(1, 10), pr(2, 20), pr(3, 30)] }));
    expect(proposalText(p!, 'en').title).toContain('review_queue');
    expect(proposalText(p!, 'pt-BR').title).toContain('fila de review');
  });
});
