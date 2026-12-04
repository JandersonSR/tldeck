import { describe, expect, it } from 'vitest';
import type { DepsRepoHealth } from '../insights/contracts.js';
import { attentionFor, newSecretAlerts, releaseStale, summarize } from './rules.js';

const row = (repo: string, over: { c?: Partial<DepsRepoHealth['dependabot']['counts']>; open?: number; days?: number | null; dstate?: 'ok' | 'unavailable' } = {}): DepsRepoHealth => ({
  repo, at: '2026-12-01T00:00:00Z',
  dependabot: { state: over.dstate ?? 'ok', counts: { critical: 0, high: 0, medium: 0, low: 0, ...over.c }, truncated: false, topPackages: [] },
  secrets: { state: 'ok', open: over.open ?? 0, truncated: false, oldestDays: null },
  freshness: { lastReleaseAt: null, daysSinceRelease: over.days ?? null, pushedAt: null, updatePrs: 0, oldestUpdatePrDays: null },
});

describe('deps rules', () => {
  it('summarizes counts and unavailable repos', () => {
    const s = summarize([row('o/a', { c: { critical: 1, high: 2 }, open: 3 }), row('o/b', { dstate: 'unavailable' })]);
    expect(s).toEqual({ configured: true, repos: 2, critical: 1, high: 2, secretAlerts: 3, unavailable: 1 });
  });

  it('attention: danger on critical, warning on threshold, danger on secrets', () => {
    const items = attentionFor([row('o/a', { c: { critical: 1 } }), row('o/b', { c: { high: 2 } }), row('o/c', { c: { medium: 4 } }), row('o/d', { open: 2 })], 'high');
    expect(items.map(i => [i.id, i.tone])).toEqual([
      ['deps_vulnerable:o/a', 'danger'], ['deps_vulnerable:o/b', 'warning'], ['secret_alerts:o/d', 'danger'],
    ]);
    expect(items[0]!.vars).toEqual({ repo: 'o/a', critical: 1, high: 0 });
    expect(attentionFor([row('o/c', { c: { medium: 4 } })], 'medium')).toHaveLength(1);
  });

  it('ignores unavailable dependabot data', () => {
    expect(attentionFor([row('o/a', { dstate: 'unavailable' })], 'low')).toEqual([]);
  });

  it('detects growth of secret alerts only', () => {
    expect(newSecretAlerts(undefined, { open: 1 })).toBe(true);
    expect(newSecretAlerts({ open: 2 }, { open: 2 })).toBe(false);
    expect(newSecretAlerts({ open: 2 }, { open: 1 })).toBe(false);
    expect(newSecretAlerts(undefined, { open: 0 })).toBe(false);
  });

  it('flags a stale release', () => {
    expect(releaseStale(row('o/a', { days: 200 }), 180)).toBe(true);
    expect(releaseStale(row('o/a', { days: 10 }), 180)).toBe(false);
    expect(releaseStale(row('o/a', { days: null }), 180)).toBe(false);
  });
});
