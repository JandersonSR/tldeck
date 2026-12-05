import { describe, expect, it } from 'vitest';
import { budgetPct, budgetTone, clockLabel, limitUntil, precisionLabel } from './office-format';

describe('precisionLabel', () => {
  it('shows a dash while nothing was judged', () => {
    expect(precisionLabel(null, 0)).toBe('—');
    expect(precisionLabel(0.9, 0)).toBe('—');
  });
  it('shows the percentage and the number judged', () => {
    expect(precisionLabel(0.875, 8)).toBe('88% (8)');
    expect(precisionLabel(0, 3)).toBe('0% (3)');
  });
});

describe('budgetPct', () => {
  it('computes and caps the share', () => {
    expect(budgetPct(5, 20)).toBe(25);
    expect(budgetPct(30, 20)).toBe(100);
  });
  it('is null without a usable limit', () => {
    expect(budgetPct(5, 0)).toBeNull();
    expect(budgetPct(5, undefined)).toBeNull();
  });
  it('maps to a tone', () => {
    expect(budgetTone(null)).toBe('neutral');
    expect(budgetTone(50)).toBe('success');
    expect(budgetTone(85)).toBe('warning');
    expect(budgetTone(100)).toBe('danger');
  });
});

describe('limitUntil', () => {
  const at = new Date(2026, 0, 5, 9, 5).getTime();
  it('formats the local clock time with two digits', () => {
    expect(clockLabel(at)).toBe('09:05');
  });
  it('shows only while the window is ahead', () => {
    expect(limitUntil(at, at - 1000)).toBe('09:05');
    expect(limitUntil(at, at)).toBeNull();
    expect(limitUntil(undefined, at)).toBeNull();
  });
});
