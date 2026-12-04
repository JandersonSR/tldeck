import { describe, expect, it } from 'vitest';
import { quantile } from './quantile.js';

describe('quantile (nearest-rank)', () => {
  it('is null without samples', () => expect(quantile([], 0.85)).toBeNull());
  it('returns the only element', () => expect(quantile([7], 0.85)).toBe(7));
  it('p85 of 1..20 is 17', () => expect(quantile(Array.from({ length: 20 }, (_, i) => i + 1), 0.85)).toBe(17));
  it('does not depend on the input order and does not mutate it', () => {
    const xs = [5, 1, 3];
    expect(quantile(xs, 0.5)).toBe(3);
    expect(xs).toEqual([5, 1, 3]);
  });
});
