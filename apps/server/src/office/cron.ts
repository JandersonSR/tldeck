// Minimal 5-field cron (minute hour day-of-month month day-of-week): `*`, lists, ranges, steps (`*/5`, `1-10/2`).
// Evaluated in the team time zone, given as a fixed offset in minutes east of UTC (TEAM_TZ_OFFSET_MIN).
// Day-of-week is 0-7 (0 and 7 are Sunday). As in classic cron, when both day-of-month and day-of-week are
// restricted a day matches if EITHER matches. Pure: no clock, no I/O.

export interface CronSpec {
  minutes: ReadonlySet<number>; hours: ReadonlySet<number>; days: ReadonlySet<number>; months: ReadonlySet<number>; weekdays: ReadonlySet<number>;
  // Field written as `*` (or with a step): decides the day-of-month / day-of-week OR rule.
  anyDay: boolean; anyWeekday: boolean;
}

const FIELDS: Array<{ name: string; min: number; max: number }> = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 },
];

const MINUTE_MS = 60_000;

function parseField(raw: string, f: { name: string; min: number; max: number }): { values: Set<number>; any: boolean } {
  const values = new Set<number>();
  let any = false;
  if (!raw) throw new Error(`empty ${f.name} field`);
  for (const part of raw.split(',')) {
    const m = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) throw new Error(`invalid ${f.name} field "${raw}"`);
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (step < 1) throw new Error(`invalid step in ${f.name} field "${raw}"`);
    let lo: number; let hi: number;
    if (m[1] === '*') {
      lo = f.min; hi = f.max === 7 ? 6 : f.max;
      any = true;
    } else if (m[1]!.includes('-')) {
      [lo, hi] = m[1]!.split('-').map(Number) as [number, number];
    } else {
      lo = Number(m[1]);
      hi = m[2] === undefined ? lo : f.max;
    }
    if (lo < f.min || hi > f.max || lo > hi) throw new Error(`${f.name} out of range (${f.min}-${f.max}) in "${raw}"`);
    for (let v = lo; v <= hi; v += step) values.add(f.name === 'day of week' && v === 7 ? 0 : v);
  }
  return { values, any };
}

/** Parses a 5-field expression. Throws an Error with a readable message when it is invalid. */
export function parseCron(expr: string): CronSpec {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5 || parts[0] === '') throw new Error(`expected 5 fields (minute hour day month weekday), got ${parts[0] === '' ? 0 : parts.length}`);
  const [mi, h, d, mo, w] = parts.map((p, i) => parseField(p, FIELDS[i]!)) as [ReturnType<typeof parseField>, ...Array<ReturnType<typeof parseField>>];
  return { minutes: mi.values, hours: h!.values, days: d!.values, months: mo!.values, weekdays: w!.values, anyDay: d!.any, anyWeekday: w!.any };
}

function dayMatches(s: CronSpec, d: Date): boolean {
  const dom = s.days.has(d.getUTCDate());
  const dow = s.weekdays.has(d.getUTCDay());
  if (s.anyDay && s.anyWeekday) return true;
  if (s.anyDay) return dow;
  if (s.anyWeekday) return dom;
  return dom || dow;
}

/** Next matching minute strictly after `afterMs` (epoch ms, UTC), or undefined if none within ~8 years (e.g. Feb 31). */
export function nextAfter(expr: string | CronSpec, afterMs: number, tzOffsetMin = 0): number | undefined {
  const s = typeof expr === 'string' ? parseCron(expr) : expr;
  const off = tzOffsetMin * MINUTE_MS;
  // Work on "local wall clock as UTC" so getUTC* reads local fields.
  let t = Math.floor((afterMs + off) / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
  const limit = t + 8 * 366 * 86_400_000;
  while (t <= limit) {
    const d = new Date(t);
    if (!s.months.has(d.getUTCMonth() + 1)) { t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); continue; }
    if (!dayMatches(s, d)) { t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); continue; }
    if (!s.hours.has(d.getUTCHours())) { t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours() + 1); continue; }
    if (!s.minutes.has(d.getUTCMinutes())) { t += MINUTE_MS; continue; }
    return t - off;
  }
  return undefined;
}
