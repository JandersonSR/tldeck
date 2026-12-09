import { describe, expect, it } from 'vitest';
import { busFactor, computeKnowledge, type KnowledgePr } from './knowledge.js';

const NOW = Date.parse('2026-11-16T12:00:00Z');
let n = 0;
const pr = (repo: string, owner: string, reviewers?: string[], daysAgo = 3): KnowledgePr =>
  ({ url: `u${n++}`, repo, owner, state: 'merged', mergedAt: new Date(NOW - daysAgo * 86_400_000), ...(reviewers ? { reviewers } : {}) });

describe('busFactor', () => {
  it('one person on everything = 1', () => expect(busFactor([new Set(['ana']), new Set(['ana', 'bia']), new Set(['ana'])])).toBe(1));
  it('spread knowledge = higher (needs more than half without anyone)', () => {
    expect(busFactor([new Set(['ana', 'bia']), new Set(['bia', 'caio']), new Set(['caio', 'ana']), new Set(['ana', 'caio'])])).toBe(3);
    expect(busFactor([new Set(['ana']), new Set(['ana']), new Set(['bia']), new Set(['caio'])])).toBe(2);
  });
  it('empty = 0', () => expect(busFactor([])).toBe(0));
});

describe('computeKnowledge', () => {
  const prs = [
    ...Array.from({ length: 6 }, () => pr('acme/api', 'Ana', ['Bruno'])),
    pr('acme/api', 'Carla', ['Bruno']),
    pr('acme/api', 'Bruno', []),
    pr('acme/web', 'Diego'),
    pr('acme/web', 'Eva', ['Diego']),
    pr('acme/old', 'Ana', ['Bruno'], 60),
    { ...pr('acme/api', 'Ana', ['Bruno']), state: 'open', mergedAt: null },
  ];
  const k = computeKnowledge(prs, 30, NOW);

  it('filters the period and unmerged PRs', () => {
    expect(k.prs).toBe(10);
    expect(k.repos.map(r => r.repo)).toEqual(['acme/api', 'acme/web']);
  });

  it('risk, dominant reviewer and unreviewed PR', () => {
    const api = k.repos[0]!;
    expect(api).toMatchObject({ prs: 8, busFactor: 2, risk: 'medium', lowData: false, unreviewed: 1, unknownReviewers: 0 });
    expect(api.reviewers[0]).toEqual({ name: 'Bruno', prs: 7 });
    expect(api.topReviewerShare).toBe(1);
    expect(k.people.find(p => p.name === 'Bruno')!.soleReviewerOf).toEqual(['acme/api']);
  });

  it('a PR without reviewer information does not count as unreviewed', () => {
    const web = k.repos[1]!;
    expect(web).toMatchObject({ lowData: true, unreviewed: 0, unknownReviewers: 1 });
    expect(k.withReviewerData).toBe(9);
  });
});

describe('computeKnowledge by feature', () => {
  const a = pr('acme/api', 'Ana', ['Bruno']), b = pr('acme/api', 'Carla', ['Ana']), c = pr('acme/web', 'Diego', []);
  const groups: Record<string, string[]> = { [a.url]: ['FEAT-X', 'FEAT-Y'], [b.url]: ['FEAT-X'], [c.url]: [] };
  const k = computeKnowledge([a, b, c], 30, NOW, p => groups[p.url] ?? []);

  it('a PR counts in each of its features; PRs without one are unmapped', () => {
    expect(Object.fromEntries(k.repos.map(r => [r.repo, r.prs]))).toEqual({ 'FEAT-X': 2, 'FEAT-Y': 1 });
    expect(k.prs).toBe(3);
    expect(k.unmapped).toBe(1);
  });

  it('person totals count each PR once', () => {
    expect(k.people.find(p => p.name === 'Ana')).toMatchObject({ authored: 1, reviewed: 1, repos: 2 });
  });
});
