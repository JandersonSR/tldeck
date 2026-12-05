import { describe, expect, it } from 'vitest';
import { nextAfter, parseCron } from './cron.js';

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());

describe('parseCron', () => {
  it('parses wildcards, lists, ranges and steps', () => {
    const c = parseCron('*/15 8-10,14 1,15 * 1-5');
    expect([...c.minutes]).toEqual([0, 15, 30, 45]);
    expect([...c.hours]).toEqual([8, 9, 10, 14]);
    expect([...c.days]).toEqual([1, 15]);
    expect(c.months.size).toBe(12);
    expect([...c.weekdays]).toEqual([1, 2, 3, 4, 5]);
    expect(c.anyDay).toBe(false);
    expect(parseCron('0 0 * * *').anyWeekday).toBe(true);
    expect([...parseCron('10-20/5 * * * *').minutes]).toEqual([10, 15, 20]);
    expect([...parseCron('5/20 * * * *').minutes]).toEqual([5, 25, 45]);
  });

  it('treats 7 as Sunday', () => {
    expect([...parseCron('0 0 * * 0,7').weekdays]).toEqual([0]);
    expect([...parseCron('0 0 * * 5-7').weekdays].sort()).toEqual([0, 5, 6]);
  });

  it.each(['', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', '5-1 * * * *', '*/0 * * * *', 'a * * * *', '1,,2 * * * *', '1- * * * *'])('rejects %j', expr => {
    expect(() => parseCron(expr)).toThrow();
  });
});

describe('nextAfter', () => {
  it('is strictly after the given instant and minute-aligned', () => {
    expect(iso(nextAfter('*/15 * * * *', at('2026-11-16T12:00:00Z')))).toBe('2026-11-16T12:15:00.000Z');
    expect(iso(nextAfter('*/15 * * * *', at('2026-11-16T12:14:59.999Z')))).toBe('2026-11-16T12:15:00.000Z');
    expect(iso(nextAfter('0 9 * * *', at('2026-11-16T09:00:00Z')))).toBe('2026-11-17T09:00:00.000Z');
  });

  it('weekdays only (Mon-Fri) skip the weekend', () => {
    // 2026-11-20 is a Friday
    expect(iso(nextAfter('0 9 * * 1-5', at('2026-11-20T09:00:00Z')))).toBe('2026-11-23T09:00:00.000Z');
    expect(iso(nextAfter('30 18 * * 6', at('2026-11-16T00:00:00Z')))).toBe('2026-11-21T18:30:00.000Z');
    expect(iso(nextAfter('0 12 * * 7', at('2026-11-16T00:00:00Z')))).toBe('2026-11-22T12:00:00.000Z');
  });

  it('applies the time zone offset (minutes east of UTC)', () => {
    expect(iso(nextAfter('0 9 * * *', at('2026-11-16T00:00:00Z'), -180))).toBe('2026-11-16T12:00:00.000Z');
    expect(iso(nextAfter('0 9 * * *', at('2026-11-16T00:00:00Z'), 60))).toBe('2026-11-16T08:00:00.000Z');
    // local midnight crossing: 23:30 at -03:00 is 02:30 UTC the next day
    expect(iso(nextAfter('30 23 * * *', at('2026-11-16T12:00:00Z'), -180))).toBe('2026-11-17T02:30:00.000Z');
  });

  it('day-of-month and day-of-week are OR-ed when both are restricted', () => {
    // the 1st OR a Monday
    expect(iso(nextAfter('0 0 1 * 1', at('2026-11-16T00:00:00Z')))).toBe('2026-11-23T00:00:00.000Z');
    expect(iso(nextAfter('0 0 1 * 1', at('2026-11-24T00:00:00Z')))).toBe('2026-11-30T00:00:00.000Z');
    expect(iso(nextAfter('0 0 1 * 1', at('2026-11-30T00:00:00Z')))).toBe('2026-12-01T00:00:00.000Z');
  });

  it('crosses months and years, and gives up on impossible dates', () => {
    expect(iso(nextAfter('0 0 1 1 *', at('2026-11-16T00:00:00Z')))).toBe('2027-01-01T00:00:00.000Z');
    expect(iso(nextAfter('0 0 29 2 *', at('2026-11-16T00:00:00Z')))).toBe('2028-02-29T00:00:00.000Z');
    expect(nextAfter('0 0 31 2 *', at('2026-11-16T00:00:00Z'))).toBeUndefined();
  });

  it('walks consecutive slots', () => {
    const slots: string[] = [];
    let t = at('2026-11-16T07:55:00Z');
    for (let i = 0; i < 3; i++) { t = nextAfter('0,30 8 * * *', t)!; slots.push(new Date(t).toISOString().slice(11, 16)); }
    expect(slots).toEqual(['08:00', '08:30', '08:00']);
  });
});
