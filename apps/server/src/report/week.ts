// Week helpers: a week is identified by its Monday (YYYY-MM-DD, team time).
const DAY = 86_400_000;

export const isWeekId = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).getUTCDay() === 1;

/** Instants (UTC ms) of the team-time week: [start, end) with end = next Monday 00:00 local. */
export function weekBounds(week: string, tzOffsetMin: number): { start: number; end: number } {
  const start = Date.parse(`${week}T00:00:00Z`) - tzOffsetMin * 60_000;
  return { start, end: start + 7 * DAY };
}

export const shiftWeek = (week: string, n: number): string => new Date(Date.parse(`${week}T00:00:00Z`) + n * 7 * DAY).toISOString().slice(0, 10);
export const sundayOf = (week: string): string => new Date(Date.parse(`${week}T00:00:00Z`) + 6 * DAY).toISOString().slice(0, 10);

/** Last millisecond of the week's Sunday in team time (the "now" used to measure that week). */
export const weekLastInstant = (week: string, tzOffsetMin: number): number => weekBounds(week, tzOffsetMin).end - 1;
