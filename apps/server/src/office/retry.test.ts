import { describe, expect, it } from 'vitest';
import { backoffMs, detectLimit, isTransient } from './retry.js';

const NOW = Date.parse('2026-11-16T12:00:00Z');
const WAIT = 30 * 60_000;

describe('backoffMs', () => {
  it('1, 5 and then 15 minutes', () => {
    expect([0, 1, 2, 3, 9].map(backoffMs)).toEqual([60_000, 300_000, 900_000, 900_000, 900_000]);
  });
});

describe('detectLimit', () => {
  it('reads the reset epoch in seconds after the pipe', () => {
    const at = Math.floor(NOW / 1000) + 7200;
    expect(detectLimit(`Claude AI usage limit reached|${at}`, '', NOW, WAIT)).toEqual({ resumeAt: at * 1000 });
  });

  it('accepts an epoch in milliseconds and looks in the result text too', () => {
    const at = NOW + 3_600_000;
    expect(detectLimit(undefined, `rate limit hit | ${at}`, NOW, WAIT)).toEqual({ resumeAt: at });
  });

  it('falls back to a fixed wait without a usable epoch (missing or in the past)', () => {
    expect(detectLimit('429 Too Many Requests', '', NOW, WAIT)).toEqual({ resumeAt: NOW + WAIT });
    expect(detectLimit('usage limit reached|1000000000', '', NOW, WAIT)).toEqual({ resumeAt: NOW + WAIT });
    expect(detectLimit('API overloaded', '', NOW, WAIT)).toEqual({ resumeAt: NOW + WAIT });
  });

  it('ignores other failures', () => {
    expect(detectLimit('invalid schema', 'text', NOW, WAIT)).toBeUndefined();
    expect(detectLimit(undefined, undefined, NOW, WAIT)).toBeUndefined();
  });
});

describe('isTransient', () => {
  it('could not start and network errors retry', () => {
    expect(isTransient({ error: 'could not start claude: spawn ENOENT', timedOut: false }, 0)).toBe(true);
    expect(isTransient({ error: 'read ECONNRESET', timedOut: false }, 2)).toBe(true);
    expect(isTransient({ error: 'API Error: 503', timedOut: false }, 0)).toBe(true);
  });

  it('a timeout retries only the first time', () => {
    expect(isTransient({ error: 'time limit reached', timedOut: true }, 0)).toBe(true);
    expect(isTransient({ error: 'time limit reached', timedOut: true }, 1)).toBe(false);
  });

  it('other errors are permanent', () => {
    expect(isTransient({ error: 'answer is not valid JSON', timedOut: false }, 0)).toBe(false);
    expect(isTransient({ error: undefined, timedOut: false }, 0)).toBe(false);
  });
});
