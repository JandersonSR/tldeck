import { describe, expect, it } from 'vitest';
import type { Decision } from '../domain/decisions.js';
import type { DoraIssue } from '../domain/dora.js';
import type { Incident } from '../domain/incidents.js';
import { buildWeekly, type WeeklyInput } from './build.js';
import { weeklyMarkdown } from './markdown.js';

const WEEK = '2026-11-23';
const issue = (key: string, deployDate: string, status = 'merged'): DoraIssue => ({
  key, title: `Issue ${key}`, deployDate, status, prs: [{ url: `${key}/pr`, createdAt: '2026-11-20T10:00:00Z' }],
});
const incident = (over: Partial<Incident> & { _id?: string }): Incident & { _id?: string } => ({
  title: 'Outage', severity: 'sev2', status: 'resolved', startedAt: '2026-11-24T10:00:00Z', resolvedAt: '2026-11-24T12:00:00Z',
  timeline: [], actions: [], postmortem: { status: 'pending' }, ...over,
});
const decision = (over: Partial<Decision> & { _id?: string }): Decision & { _id?: string } => ({
  title: 'Pick a queue', kind: 'adr', status: 'proposed', source: 'manual', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', ...over,
});

const input = (over: Partial<WeeklyInput> = {}): WeeklyInput => ({
  week: WEEK, now: Date.parse('2026-12-01T10:00:00Z'), prs: [], incidents: [], decisions: [],
  risk: { open: 3, high: 1, items: [] },
  flow: { wipLimit: null, overLimit: [], stale: [] },
  ci: { configured: false, workflows: 0, failureRate: null, flakyRuns: 0, p85DurationMs: null, worst: [] },
  slo: { configured: false, items: [] },
  proposals: [], followups: [], ...over,
});

describe('buildWeekly', () => {
  it('is well formed when everything is empty', () => {
    const r = buildWeekly(input());
    expect(r).toMatchObject({ week: WEEK, weekEnd: '2026-11-29', deliveries: [] });
    expect(r.dora.current.deploys).toBe(0);
    expect(r.incidents).toEqual({ opened: [], resolved: [], open: [] });
  });

  it('counts only the deliveries of the week and compares with the previous one', () => {
    const r = buildWeekly(input({
      prs: [issue('a', '2026-11-23'), issue('b', '2026-11-29'), issue('c', '2026-11-30'), issue('d', '2026-11-16'), issue('e', '2026-11-25', 'review_queue')],
    }));
    expect(r.deliveries.map(d => d.key)).toEqual(['a', 'b']);
    expect(r.dora.current.deploys).toBe(2);
    expect(r.dora.previous.deploys).toBe(1);
  });

  it('splits incidents into opened, resolved and still open', () => {
    const r = buildWeekly(input({
      incidents: [
        incident({ _id: 'i1' }),
        incident({ _id: 'i2', status: 'open', resolvedAt: null, startedAt: '2026-11-10T00:00:00Z' }),
        incident({ _id: 'i3', startedAt: '2026-12-02T00:00:00Z', resolvedAt: '2026-12-02T01:00:00Z' }),
      ],
    }));
    expect(r.incidents.opened.map(i => i.id)).toEqual(['i1']);
    expect(r.incidents.resolved.map(i => i.id)).toEqual(['i1']);
    expect(r.incidents.open.map(i => i.id)).toEqual(['i2']);
  });

  it('lists open decisions with the overdue first', () => {
    const r = buildWeekly(input({
      decisions: [decision({ _id: 'd1', decideBy: '2026-12-30' }), decision({ _id: 'd2', decideBy: '2026-11-20' }), decision({ _id: 'd3', status: 'decided' })],
    }));
    expect(r.decisions.open.map(d => d.id)).toEqual(['d2', 'd1']);
    expect(r.decisions.alerts.overdue).toBe(1);
  });

  it('renders Markdown in both languages', () => {
    const r = buildWeekly(input({
      prs: [issue('a', '2026-11-24')],
      followups: [{ decisionId: 'x', title: 'Cut queue time', week: '2026-11-16', proposalId: 'p', metric: 'flow:review_queue', baseline: 7_200_000, current: 3_600_000, unit: 'ms', verdict: 'improved' }],
    }));
    expect(weeklyMarkdown(r, 'en')).toMatch(/# Weekly report[\s\S]*Issue a[\s\S]*improved/);
    expect(weeklyMarkdown(r, 'pt-BR')).toMatch(/# Relatório semanal[\s\S]*melhorou/);
  });
});
