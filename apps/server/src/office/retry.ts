// Failure classification for the office queue (pure): usage limits pause everything, transient errors retry with backoff.
import type { RunResult } from '../agents/claude-runner.js';

const LIMIT_RE = /usage limit|rate limit|429|overloaded/i;
const NETWORK_RE = /could not start claude|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network|\b50[234]\b/i;
const BACKOFF_MIN = [1, 5, 15];

/** Delay before retry number `attempts + 1` (1, 5, then 15 minutes). */
export const backoffMs = (attempts: number): number => BACKOFF_MIN[Math.min(attempts, BACKOFF_MIN.length - 1)]! * 60_000;

/**
 * A usage/rate limit shows up in the error or the result text; the CLI may append "|<unix epoch>" with the reset time.
 * Returns when the queue may resume (ms), or undefined when the failure is not a limit.
 */
export function detectLimit(error: string | undefined, resultText: string | undefined, now: number, fallbackWaitMs: number): { resumeAt: number } | undefined {
  const text = `${error ?? ''}\n${resultText ?? ''}`;
  if (!LIMIT_RE.test(text)) return undefined;
  const epoch = /\|\s*(\d{10,13})\b/.exec(text)?.[1];
  if (epoch) {
    const n = Number(epoch);
    const ms = n < 1e12 ? n * 1000 : n; // seconds or milliseconds
    if (ms > now) return { resumeAt: ms };
  }
  return { resumeAt: now + fallbackWaitMs };
}

/** Worth retrying: could not start, network trouble, or the first timeout. */
export function isTransient(r: Pick<RunResult, 'error' | 'timedOut'>, attempts: number): boolean {
  if (r.timedOut) return attempts === 0;
  return NETWORK_RE.test(r.error ?? '');
}
