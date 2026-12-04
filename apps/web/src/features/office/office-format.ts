// Small pure helpers for the office screen (precision label, budget usage).

/** "87% (12)" for judged answers, "—" while nothing was judged. precision is a 0..1 share. */
export function precisionLabel(precision: number | null, judged: number): string {
  if (precision === null || judged <= 0) return '—';
  return `${Math.round(precision * 100)}% (${judged})`;
}

/** Share of the limit already used, 0..100 (capped); null when there is no usable limit. */
export function budgetPct(used: number, max: number | undefined): number | null {
  if (!max || max <= 0 || !Number.isFinite(used)) return null;
  return Math.min(100, Math.max(0, Math.round((used / max) * 100)));
}

/** Tone of a budget bar: danger from 100%, warning from 80%. */
export function budgetTone(pct: number | null): 'danger' | 'warning' | 'success' | 'neutral' {
  if (pct === null) return 'neutral';
  return pct >= 100 ? 'danger' : pct >= 80 ? 'warning' : 'success';
}
