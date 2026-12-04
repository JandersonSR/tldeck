// Pure SLO math: error budget consumed and burn rate. Process metric, never about people.
import type { SloDef } from './file.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export type Interval = [number, number];

export interface IncidentLite { id: string; title: string; severity: string; services: string[]; startedAt: number; mitigatedAt: number | null; resolvedAt: number | null }
export interface InfraEventLite { kind: 'alert_fired' | 'alert_resolved'; fingerprint: string; resourceId?: string | undefined; resourceName?: string | undefined; at: number; durationMs?: number | undefined }

export interface SloResult {
  id: string; name: string; objective: number; windowDays: number; source: SloDef['source']['type'];
  /** Catalog service id this SLO belongs to (optional). */
  service?: string | undefined;
  /** Fraction of the error budget used (1 = exhausted). null when it could not be measured. */
  consumed: number | null; burnRate: number | null; freeze: boolean;
  badRatio: number | null; error?: string | undefined;
  incidents: Array<{ id: string; title: string; severity: string }>;
}

export const budgetOf = (objective: number): number => 1 - objective / 100;

/** Union of intervals clipped to [from, to] (overlaps are not counted twice). */
export function unionMs(ints: Interval[], from: number, to: number): number {
  const clipped = ints.map(([a, b]): Interval => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: Interval | null = null;
  for (const i of clipped) {
    if (!cur) cur = [i[0], i[1]];
    else if (i[0] <= cur[1]) cur[1] = Math.max(cur[1], i[1]);
    else { total += cur[1] - cur[0]; cur = [i[0], i[1]]; }
  }
  return cur ? total + cur[1] - cur[0] : total;
}

export function incidentIntervals(slo: Extract<SloDef['source'], { type: 'incidents' }>, incidents: IncidentLite[], now: number): Array<{ inc: IncidentLite; iv: Interval }> {
  const svc = new Set(slo.services.map(s => s.toLowerCase()));
  return incidents
    .filter(i => slo.severities.includes(i.severity as never) && (svc.size === 0 || i.services.some(s => svc.has(s.toLowerCase()))))
    .map(inc => ({ inc, iv: [inc.startedAt, inc.mitigatedAt ?? inc.resolvedAt ?? now] as Interval }));
}

/** Down time of resources whose "status:" alerts match resourceRe: resolved ones plus the one firing now. */
export function infraIntervals(slo: Extract<SloDef['source'], { type: 'infra' }>, events: InfraEventLite[], now: number): Interval[] {
  const re = new RegExp(slo.resourceRe, 'i');
  const mine = events.filter(e => e.fingerprint.startsWith('status:') && re.test(`${e.resourceName ?? ''} ${e.resourceId ?? ''}`));
  const out: Interval[] = [];
  const lastFired = new Map<string, number>();
  const lastResolved = new Map<string, number>();
  for (const e of mine) {
    if (e.kind === 'alert_resolved') {
      if (e.durationMs) out.push([e.at - e.durationMs, e.at]);
      lastResolved.set(e.fingerprint, Math.max(lastResolved.get(e.fingerprint) ?? 0, e.at));
    } else lastFired.set(e.fingerprint, Math.max(lastFired.get(e.fingerprint) ?? 0, e.at));
  }
  for (const [fp, at] of lastFired) if (at > (lastResolved.get(fp) ?? 0)) out.push([at, now]);
  return out;
}

export interface ComputeInput {
  now: number; freezeAt: number;
  incidents: IncidentLite[]; infraEvents: InfraEventLite[];
  /** Prometheus: error ratio over the whole window and over the last hour (already queried). */
  prom?: { window: number | null; hour: number | null } | undefined;
  error?: string | undefined;
}

export function computeSlo(slo: SloDef, inp: ComputeInput): SloResult {
  const budget = budgetOf(slo.objective);
  const { now } = inp;
  const winMs = slo.windowDays * DAY;
  let bad: number | null;
  let burnRatio: number | null;
  let linked: SloResult['incidents'] = [];

  if (slo.source.type === 'prometheus') {
    bad = inp.prom?.window ?? null;
    burnRatio = inp.prom?.hour ?? null;
  } else {
    let ivs: Interval[];
    if (slo.source.type === 'incidents') {
      const items = incidentIntervals(slo.source, inp.incidents, now);
      ivs = items.map(x => x.iv);
      linked = items.filter(x => unionMs([x.iv], now - winMs, now) > 0).map(x => ({ id: x.inc.id, title: x.inc.title, severity: x.inc.severity }));
    } else ivs = infraIntervals(slo.source, inp.infraEvents, now);
    bad = unionMs(ivs, now - winMs, now) / winMs;
    burnRatio = unionMs(ivs, now - DAY, now) / DAY;
  }
  const consumed = bad === null ? null : bad / budget;
  return {
    id: slo.id, name: slo.name, objective: slo.objective, windowDays: slo.windowDays, source: slo.source.type,
    ...(slo.service ? { service: slo.service } : {}),
    consumed, burnRate: burnRatio === null ? null : burnRatio / budget,
    freeze: consumed !== null && consumed * 100 >= inp.freezeAt, badRatio: bad, error: inp.error, incidents: linked,
  };
}
