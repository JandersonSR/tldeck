import { describe, expect, it } from 'vitest';
import { learningThemes, splitLessons, type LearningInput } from './compute.js';

const NOW = Date.parse('2026-12-01T00:00:00Z');
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();
const base = (over: Partial<LearningInput> = {}): LearningInput => ({
  findings: [], incidents: [], lessons: [], windowDays: 30, minEvidence: 3, now: NOW, ...over,
});
const finding = (title: string, over = {}) => ({ at: ago(5), severity: 'high', title, decision: 'accepted' as const, ...over });

describe('learningThemes', () => {
  it('counts accepted findings only and ignores eval runs', () => {
    const r = learningThemes(base({
      findings: [
        finding('Missing tests A'), finding('Missing tests B'), finding('Missing tests C'),
        finding('Missing tests D', { decision: 'rejected' }),
        finding('Missing tests E', { evalCaseId: 'case-1' }),
        finding('Missing tests F', { decision: null }),
      ],
    }));
    expect(r.themes).toHaveLength(1);
    expect(r.themes[0]).toMatchObject({ theme: 'tests', evidence: { findings: 3, incidents: 0, lessons: 0 }, score: 12 });
  });

  it('drops themes under the minimum evidence and the "other" theme', () => {
    const r = learningThemes(base({
      findings: [finding('Missing tests A'), finding('Missing tests B'), finding('Something odd'), finding('Something odd'), finding('Something odd')],
    }));
    expect(r.themes).toEqual([]);
  });

  it('combines findings, incidents and lessons with their weights', () => {
    const r = learningThemes(base({
      minEvidence: 3,
      findings: [finding('Token in log', { severity: 'blocker' })],
      incidents: [{ startedAt: ago(3), severity: 'sev1', title: 'Credential leak' }],
      lessons: [{ at: ago(3), text: 'Rotate secrets after exposure' }],
    }));
    expect(r.themes[0]).toMatchObject({ theme: 'security', score: 5 + 5 + 2, evidence: { findings: 1, incidents: 1, lessons: 1 } });
  });

  it('computes the trend against the previous window', () => {
    const mk = (days: number, n: number) => Array.from({ length: n }, (_, i) => finding(`Missing tests ${days}-${i}`, { at: ago(days) }));
    expect(learningThemes(base({ findings: [...mk(5, 5), ...mk(40, 2)] })).themes[0]?.trend).toBe('up');
    expect(learningThemes(base({ findings: [...mk(5, 3), ...mk(40, 6)] })).themes[0]?.trend).toBe('down');
    expect(learningThemes(base({ findings: [...mk(5, 3), ...mk(40, 3)] })).themes[0]?.trend).toBe('same');
    expect(learningThemes(base({ findings: mk(5, 3) })).themes[0]?.trend).toBe('new');
  });

  it('masks examples and keeps the top 5 themes', () => {
    const r = learningThemes(base({
      minEvidence: 1, mask: s => s.replace(/ghp_\w+/g, '[masked]'),
      findings: [finding('Missing tests ghp_abc123'), finding('Token handling'), finding('Retry on error'), finding('Validate input'), finding('Slow query cache'), finding('Rename variable')],
    }));
    expect(r.themes).toHaveLength(5);
    expect(JSON.stringify(r)).not.toContain('ghp_abc123');
  });

  it('has no key that points at a person', () => {
    const r = learningThemes(base({
      minEvidence: 1,
      findings: [finding('Missing tests')],
      incidents: [{ startedAt: ago(2), severity: 'sev2', title: 'Deploy rollback' }],
      lessons: [{ at: ago(2), text: 'Add monitoring' }],
    }));
    expect(JSON.stringify(r)).not.toMatch(/author|owner|login|person/i);
  });

  it('translates topics to PT when asked', () => {
    const r = learningThemes(base({ minEvidence: 1, lang: 'pt-BR', findings: [finding('Missing tests')] }));
    expect(r.themes[0]?.topics[0]).toBe('Testes de contrato');
  });
});

describe('splitLessons', () => {
  it('breaks lines and sentences', () => {
    expect(splitLessons('- Add alerts.\n- Rotate keys. Review runbooks')).toEqual(['Add alerts.', 'Rotate keys.', 'Review runbooks']);
  });
});
