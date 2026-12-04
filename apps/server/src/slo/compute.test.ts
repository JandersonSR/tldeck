import { describe, expect, it } from 'vitest';
import { computeSlo, unionMs, type IncidentLite, type InfraEventLite } from './compute.js';
import type { SloDef } from './file.js';

const DAY = 86_400_000, HOUR = 3_600_000, MIN = 60_000;
const NOW = Date.parse('2030-06-30T12:00:00Z');
const base = { now: NOW, freezeAt: 100, incidents: [] as IncidentLite[], infraEvents: [] as InfraEventLite[] };
const inc = (o: Partial<IncidentLite>): IncidentLite => ({ id: 'i1', title: 'Outage', severity: 'sev1', services: ['api'], startedAt: NOW - HOUR, mitigatedAt: null, resolvedAt: null, ...o });
const slo = (source: SloDef['source'], o: Partial<SloDef> = {}): SloDef => ({ id: 's', name: 'S', objective: 99.9, windowDays: 28, source, ...o });

describe('unionMs', () => {
  it('does not count overlaps twice and clips to the window', () => {
    expect(unionMs([[0, 10], [5, 20], [30, 40]], 0, 100)).toBe(30);
    expect(unionMs([[-50, 10]], 0, 100)).toBe(10);
    expect(unionMs([], 0, 100)).toBe(0);
  });
});

describe('computeSlo / incidents', () => {
  const src: SloDef['source'] = { type: 'incidents', services: ['api'], severities: ['sev1', 'sev2'] };
  it('uses mitigatedAt, then resolvedAt, then now', () => {
    const mit = computeSlo(slo(src), { ...base, incidents: [inc({ startedAt: NOW - 2 * DAY, mitigatedAt: NOW - 2 * DAY + 40 * MIN, resolvedAt: NOW - DAY })] });
    expect(mit.badRatio).toBeCloseTo(40 * MIN / (28 * DAY), 8);
    // budget 0.1% of 28d = 40.32 min -> 40 min is ~99% consumed
    expect(mit.consumed).toBeCloseTo(0.992, 2);
    expect(mit.freeze).toBe(false);
    const open = computeSlo(slo(src), { ...base, incidents: [inc({ startedAt: NOW - HOUR })] });
    expect(open.badRatio).toBeCloseTo(HOUR / (28 * DAY), 8);
    expect(open.freeze).toBe(true);
    expect(open.incidents).toEqual([{ id: 'i1', title: 'Outage', severity: 'sev1' }]);
  });
  it('clips to the window and filters severity and service', () => {
    const r = computeSlo(slo(src), { ...base, incidents: [
      inc({ id: 'old', startedAt: NOW - 40 * DAY, resolvedAt: NOW - 30 * DAY }),
      inc({ id: 'sev3', severity: 'sev3' }),
      inc({ id: 'other', services: ['web'] }),
    ] });
    expect(r.consumed).toBe(0);
    expect(r.incidents).toEqual([]);
  });
  it('burn rate = last 24h ratio over the budget', () => {
    const r = computeSlo(slo(src), { ...base, incidents: [inc({ startedAt: NOW - 3 * HOUR, mitigatedAt: NOW - 2 * HOUR })] });
    expect(r.burnRate).toBeCloseTo((HOUR / DAY) / 0.001, 6);
  });
  it('freezes at the configured threshold', () => {
    const half = [inc({ startedAt: NOW - 3 * DAY, mitigatedAt: NOW - 3 * DAY + 25 * MIN })];
    expect(computeSlo(slo(src), { ...base, incidents: half, freezeAt: 50 }).freeze).toBe(true);
    expect(computeSlo(slo(src), { ...base, incidents: half, freezeAt: 80 }).freeze).toBe(false);
  });
});

describe('computeSlo / infra', () => {
  const src: SloDef['source'] = { type: 'infra', resourceRe: '^api-' };
  it('sums resolved status alerts of matching resources plus the one firing now', () => {
    const events: InfraEventLite[] = [
      { kind: 'alert_resolved', fingerprint: 'status:r1', resourceName: 'api-prod', at: NOW - DAY, durationMs: 10 * MIN },
      { kind: 'alert_resolved', fingerprint: 'status:r2', resourceName: 'worker', at: NOW - DAY, durationMs: 99 * MIN },
      { kind: 'alert_resolved', fingerprint: 'grafana:x', resourceName: 'api-prod', at: NOW - DAY, durationMs: 99 * MIN },
      { kind: 'alert_fired', fingerprint: 'status:r3', resourceName: 'api-eu', at: NOW - 5 * MIN },
    ];
    const r = computeSlo(slo(src), { ...base, infraEvents: events });
    expect(r.badRatio).toBeCloseTo(15 * MIN / (28 * DAY), 8);
  });
  it('a resolved firing is not counted as still open', () => {
    const events: InfraEventLite[] = [
      { kind: 'alert_fired', fingerprint: 'status:r1', resourceName: 'api-prod', at: NOW - 30 * MIN },
      { kind: 'alert_resolved', fingerprint: 'status:r1', resourceName: 'api-prod', at: NOW - 20 * MIN, durationMs: 10 * MIN },
    ];
    expect(computeSlo(slo(src), { ...base, infraEvents: events }).badRatio).toBeCloseTo(10 * MIN / (28 * DAY), 8);
  });
});

describe('computeSlo / prometheus', () => {
  const src: SloDef['source'] = { type: 'prometheus', errorRatio: 'x' };
  it('uses the queried ratios', () => {
    const r = computeSlo(slo(src, { objective: 99 }), { ...base, prom: { window: 0.005, hour: 0.03 } });
    expect(r.consumed).toBeCloseTo(0.5);
    expect(r.burnRate).toBeCloseTo(3);
  });
  it('null when the query failed', () => {
    const r = computeSlo(slo(src), { ...base, prom: undefined, error: 'boom' });
    expect(r.consumed).toBeNull();
    expect(r.freeze).toBe(false);
    expect(r.error).toBe('boom');
  });
});
