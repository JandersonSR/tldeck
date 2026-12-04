// Budget math for FinOps (pure): months in the team's time zone, projection, thresholds and totals.
import type { CostLine } from '../insights/contracts.js';

const DAY = 86_400_000;

/** "YYYY-MM" of an instant in the team's time zone. */
export const monthKey = (ms: number, tzOffsetMin: number): string => new Date(ms + tzOffsetMin * 60_000).toISOString().slice(0, 7);

/** The last `n` months ending at `ms`, oldest first. */
export function lastMonths(ms: number, tzOffsetMin: number, n: number): string[] {
  const [y, m] = monthKey(ms, tzOffsetMin).split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

/** Instant (ms) when the month starts in the team's time zone. */
export const monthStartMs = (month: string, tzOffsetMin: number): number => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return Date.UTC(y, m - 1, 1) - tzOffsetMin * 60_000;
};

export const daysInMonth = (month: string): number => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Month-to-date → expected total: mtd / days elapsed × days in the month (at least one day elapsed). */
export function project(mtd: number, nowMs: number, tzOffsetMin: number): number {
  const month = monthKey(nowMs, tzOffsetMin);
  const elapsed = Math.max(1, (nowMs - monthStartMs(month, tzOffsetMin)) / DAY);
  return (mtd / elapsed) * daysInMonth(month);
}

export const pctOf = (amount: number | null, budget: number | null | undefined): number | null =>
  amount === null || !budget || budget <= 0 ? null : (amount / budget) * 100;

/** Thresholds (%) reached by `pct` that were not notified yet, ascending. */
export function crossed(pct: number | null, alertPcts: number[], notified: number[]): number[] {
  if (pct === null) return [];
  return [...new Set(alertPcts)].filter(p => pct >= p && !notified.includes(p)).sort((a, b) => a - b);
}

/** Sums only lines in `currency` with a value; other currencies are listed apart (no conversion). */
export function totals(lines: CostLine[], currency: string): { amount: number | null; notSummed: CostLine[] } {
  let sum: number | null = null;
  const notSummed: CostLine[] = [];
  for (const l of lines) {
    if (l.amount === null || l.state !== 'ok') continue;
    if (l.currency === currency) sum = (sum ?? 0) + l.amount;
    else notSummed.push(l);
  }
  return { amount: sum, notSummed };
}
