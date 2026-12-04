// Flow health rules (pure): WIP per person and PRs waiting longer than usual. Process signals, never a ranking of people.
import { quantile } from '../domain/quantile.js';
import { isDone, type DeployStatus } from '../domain/pr-status.js';

export const STALE_STATUSES = ['review_queue', 're_review', 'waiting_approves'] as const;
export type StaleStatus = (typeof STALE_STATUSES)[number];

const HOUR = 3_600_000;
const DAY = 86_400_000;
const HISTORY_DAYS = 90;

export interface WipPr { author?: string | undefined; owner: string; state: 'open' | 'closed' | 'merged'; isDraft?: boolean | undefined; status: DeployStatus }
export interface HistoryEntry { status: DeployStatus; enteredAt: Date | string; leftAt: Date | string | null }
export interface Threshold { hours: number; samples: number; fallback: boolean }
export type Thresholds = Record<StaleStatus, Threshold>;
export interface OpenPr { url: string; title: string; status: DeployStatus; enteredAt: Date | string }
export interface StalePr { url: string; title: string; status: string; waitingHours: number; thresholdHours: number }

/** Open, non-draft PRs per author (owner when there is no author); only people above the limit, in alphabetical order. */
export function wipOver(prs: WipPr[], limit: number | null | undefined): Array<{ person: string; open: number }> {
  if (!limit || limit < 1) return [];
  const counts = new Map<string, number>();
  for (const p of prs) {
    if (p.state !== 'open' || p.isDraft || isDone(p.status)) continue;
    const who = p.author || p.owner;
    if (!who) continue;
    counts.set(who, (counts.get(who) ?? 0) + 1);
  }
  return [...counts].filter(([, n]) => n > limit).map(([person, open]) => ({ person, open }))
    .sort((a, b) => a.person.localeCompare(b.person));
}

/** Per status: the percentile of the closed stays of the last 90 days, or the fallback with too few samples. */
export function staleThresholds(history: HistoryEntry[], pct: number, minSamples: number, fallbackH: number, now = Date.now()): Thresholds {
  const since = now - HISTORY_DAYS * DAY;
  const out = {} as Thresholds;
  for (const status of STALE_STATUSES) {
    const durs: number[] = [];
    for (const h of history) {
      if (h.status !== status || !h.leftAt) continue;
      const left = new Date(h.leftAt).getTime(), entered = new Date(h.enteredAt).getTime();
      if (!Number.isFinite(left) || !Number.isFinite(entered) || left < since || left < entered) continue;
      durs.push(left - entered);
    }
    const q = durs.length >= minSamples ? quantile(durs, pct / 100) : null;
    out[status] = q === null
      ? { hours: fallbackH, samples: durs.length, fallback: true }
      : { hours: Math.round((q / HOUR) * 10) / 10, samples: durs.length, fallback: false };
  }
  return out;
}

/** Open PRs that have waited in their current status longer than the threshold, longest wait first. */
export function stalePrs(open: OpenPr[], thresholds: Thresholds, now = Date.now()): StalePr[] {
  const out: StalePr[] = [];
  for (const p of open) {
    if (!(STALE_STATUSES as readonly string[]).includes(p.status)) continue;
    const th = thresholds[p.status as StaleStatus];
    const waited = now - new Date(p.enteredAt).getTime();
    if (!Number.isFinite(waited) || waited <= th.hours * HOUR) continue;
    out.push({ url: p.url, title: p.title, status: p.status, waitingHours: Math.round(waited / HOUR), thresholdHours: Math.round(th.hours) });
  }
  return out.sort((a, b) => b.waitingHours - a.waitingHours || a.url.localeCompare(b.url));
}
