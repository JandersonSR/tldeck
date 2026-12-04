import { describe, expect, it } from 'vitest';
import type { MergeState } from './github-merge.js';
import { evaluate } from './rules.js';

const SHA = 'a'.repeat(40);
const cfg = (over: Partial<{ enabled: boolean; method: 'repo' | 'squash' | 'merge' | 'rebase' }> = {}) =>
  ({ merge: { enabled: true, method: 'repo' as const, ...over }, deploy: { prodBranches: ['production', 'production-*'] } }) as never;
const state = (over: Partial<MergeState> = {}): MergeState => ({
  url: 'https://github.com/o/r/pull/1', title: 'T', state: 'OPEN', isDraft: false, base: 'main', head: 'feat', headSha: SHA,
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', author: 'ann',
  reviews: [], lastCommitOid: SHA, rollup: 'SUCCESS', defaultMethod: 'squash',
  allowed: { squash: true, merge: true, rebase: false }, ...over,
});

describe('evaluate (merge rules)', () => {
  it('is ready when everything holds, using the repo default method', () => {
    expect(evaluate(state(), cfg())).toEqual({ ready: true, reasons: [], method: 'squash' });
  });
  it('disabled', () => expect(evaluate(state(), cfg({ enabled: false })).reasons).toContain('disabled'));
  it('not open, draft, production base', () => {
    expect(evaluate(state({ state: 'MERGED' }), cfg()).reasons).toContain('not_open');
    expect(evaluate(state({ isDraft: true }), cfg()).reasons).toContain('draft');
    expect(evaluate(state({ base: 'production-api' }), cfg()).reasons).toContain('production_base');
  });
  it('checks must be SUCCESS on the head commit', () => {
    expect(evaluate(state({ rollup: null }), cfg()).reasons).toContain('checks_not_green');
    expect(evaluate(state({ rollup: 'FAILURE' }), cfg()).reasons).toContain('checks_not_green');
    expect(evaluate(state({ lastCommitOid: 'b'.repeat(40) }), cfg()).reasons).toContain('checks_not_green');
  });
  it('approval: decision, or reviews when the decision is null (last review per person, author excluded)', () => {
    expect(evaluate(state({ reviewDecision: 'REVIEW_REQUIRED' }), cfg()).reasons).toContain('not_approved');
    const ok = state({ reviewDecision: null, reviews: [{ state: 'APPROVED', author: 'bob' }] });
    expect(evaluate(ok, cfg()).ready).toBe(true);
    const self = state({ reviewDecision: null, reviews: [{ state: 'APPROVED', author: 'ann' }] });
    expect(evaluate(self, cfg()).reasons).toContain('not_approved');
    const changed = state({ reviewDecision: null, reviews: [{ state: 'APPROVED', author: 'bob' }, { state: 'CHANGES_REQUESTED', author: 'cy' }] });
    expect(evaluate(changed, cfg()).reasons).toContain('not_approved');
    const reversed = state({ reviewDecision: null, reviews: [{ state: 'CHANGES_REQUESTED', author: 'bob' }, { state: 'APPROVED', author: 'bob' }] });
    expect(evaluate(reversed, cfg()).ready).toBe(true);
  });
  it('mergeability: null status falls back to mergeable only', () => {
    expect(evaluate(state({ mergeStateStatus: null }), cfg()).ready).toBe(true);
    expect(evaluate(state({ mergeStateStatus: 'BEHIND' }), cfg()).reasons).toContain('not_mergeable');
    expect(evaluate(state({ mergeable: 'CONFLICTING' }), cfg()).reasons).toContain('not_mergeable');
    expect(evaluate(state({ mergeStateStatus: 'HAS_HOOKS' }), cfg()).ready).toBe(true);
  });
  it('method: configured one must be allowed', () => {
    expect(evaluate(state(), cfg({ method: 'rebase' })).reasons).toContain('method_not_allowed');
    expect(evaluate(state(), cfg({ method: 'merge' })).method).toBe('merge');
  });
  it('sha mismatch', () => {
    expect(evaluate(state(), cfg(), 'c'.repeat(40)).reasons).toContain('sha_mismatch');
    expect(evaluate(state(), cfg(), SHA).ready).toBe(true);
  });
});
