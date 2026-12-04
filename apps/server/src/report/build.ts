// Weekly report: pure assembly of what the deck already knows (deliveries, DORA, incidents, decisions, signals).
// Process only: nothing here ranks or names people besides decision owners already on the log.
import { decisionAlerts, OPEN_DECISION, type Decision, type DecisionAlerts } from '../domain/decisions.js';
import { computeDora, type Dora, type DoraIssue } from '../domain/dora.js';
import type { Incident } from '../domain/incidents.js';
import type { CiSummary, FlowHealthSummary, LearningSummary, RiskSummary, SloSummary } from '../insights/contracts.js';
import type { FollowUpVerdict, KaizenProposal } from './kaizen.js';
import { shiftWeek, sundayOf, weekBounds, weekLastInstant } from './week.js';

type When = Date | string;
const ts = (d: When | null | undefined) => (d ? new Date(d).getTime() : NaN);
const iso = (d: When | null | undefined) => (d ? new Date(d).toISOString() : undefined);

export interface DoraBrief {
  deploys: number; leadMedianMs: number | null; changeFailureRate: number | null; failures: number;
  restoreMedianMs: number | null; incidentsResolved: number;
}
export interface IncidentBrief { id: string; title: string; severity: string; status: string; startedAt: string; resolvedAt?: string; postmortem: string }
export interface DecisionBrief { id: string; title: string; status: string; owner?: string; decideBy?: string; overdue: boolean }
export interface FollowUp {
  decisionId: string; title: string; week: string; proposalId: string; metric: string;
  baseline: number | null; current: number | null; unit: 'ms' | 'ratio' | 'count'; verdict: FollowUpVerdict;
}

export interface WeeklyReport {
  week: string; weekEnd: string; generatedAt: string;
  deliveries: Array<{ key: string; title: string; deployDate: string }>;
  dora: { current: DoraBrief; previous: DoraBrief };
  signals: { risk: RiskSummary; flow: FlowHealthSummary; ci: CiSummary; slo: SloSummary };
  incidents: { opened: IncidentBrief[]; resolved: IncidentBrief[]; open: IncidentBrief[] };
  decisions: { alerts: DecisionAlerts; open: DecisionBrief[] };
  proposals: KaizenProposal[];
  followups: FollowUp[];
  learning?: LearningSummary;
}

export interface WeeklyInput {
  week: string; tzOffsetMin?: number; now?: number; failureRe?: string | undefined;
  prs: DoraIssue[]; incidents: Array<Incident & { _id?: unknown }>; decisions: Array<Decision & { _id?: unknown }>;
  risk: RiskSummary; flow: FlowHealthSummary; ci: CiSummary; slo: SloSummary;
  proposals: KaizenProposal[]; followups: FollowUp[];
  learning?: LearningSummary;
}

const brief = (d: Dora): DoraBrief => ({
  deploys: d.deploys.items, leadMedianMs: d.leadTime.medianMs, changeFailureRate: d.changeFailure.rate, failures: d.changeFailure.failures,
  restoreMedianMs: d.recovery.medianMs, incidentsResolved: d.recovery.resolved,
});

const incBrief = (i: Incident & { _id?: unknown }): IncidentBrief => ({
  id: String(i._id ?? ''), title: i.title, severity: i.severity, status: i.status, startedAt: iso(i.startedAt)!,
  ...(i.resolvedAt ? { resolvedAt: iso(i.resolvedAt)! } : {}), postmortem: i.postmortem.status,
});

export function buildWeekly(input: WeeklyInput): WeeklyReport {
  const tz = input.tzOffsetMin ?? 0;
  const now = input.now ?? Date.now();
  const { start, end } = weekBounds(input.week, tz);
  const monday = input.week;
  const sunday = sundayOf(monday);
  const prevMonday = shiftWeek(monday, -1);

  const inDays = (from: string, to: string) => (i: DoraIssue) => !!i.deployDate && i.deployDate >= from && i.deployDate <= to;
  const dora = (from: string, to: string, week: string) => computeDora(
    input.prs.filter(inDays(from, to)), input.incidents,
    { days: 7, now: weekLastInstant(week, tz), tzOffsetMin: tz, ...(input.failureRe ? { failureRe: input.failureRe } : {}) },
  );

  const seen = new Set<string>();
  const deliveries = input.prs.filter(i => (i.status === 'merged' || i.status === 'production') && inDays(monday, sunday)(i) && !seen.has(i.key) && !!seen.add(i.key))
    .map(i => ({ key: i.key, title: i.title, deployDate: i.deployDate! }))
    .sort((a, b) => a.deployDate.localeCompare(b.deployDate) || a.title.localeCompare(b.title)).slice(0, 100);

  const today = new Date(Math.min(now + tz * 60_000, Date.parse(`${sunday}T00:00:00Z`))).toISOString().slice(0, 10);
  const open = input.decisions.filter(d => OPEN_DECISION.includes(d.status));
  const openBrief: DecisionBrief[] = open.map(d => ({
    id: String(d._id ?? ''), title: d.title, status: d.status, ...(d.owner ? { owner: d.owner } : {}), ...(d.decideBy ? { decideBy: d.decideBy } : {}),
    overdue: !!d.decideBy && d.decideBy < today,
  })).sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.decideBy ?? '9999').localeCompare(b.decideBy ?? '9999') || a.title.localeCompare(b.title)).slice(0, 20);

  const within = (d: When | null | undefined) => { const t = ts(d); return t >= start && t < end; };
  return {
    week: monday, weekEnd: sunday, generatedAt: new Date(now).toISOString(),
    deliveries,
    dora: { current: brief(dora(monday, sunday, monday)), previous: brief(dora(prevMonday, sundayOf(prevMonday), prevMonday)) },
    signals: { risk: input.risk, flow: input.flow, ci: input.ci, slo: input.slo },
    incidents: {
      opened: input.incidents.filter(i => within(i.startedAt)).map(incBrief),
      resolved: input.incidents.filter(i => within(i.resolvedAt)).map(incBrief),
      open: input.incidents.filter(i => i.status !== 'resolved' && ts(i.startedAt) < end).map(incBrief),
    },
    decisions: { alerts: decisionAlerts(input.decisions, today), open: openBrief },
    proposals: input.proposals.slice(0, 3),
    followups: input.followups,
    ...(input.learning ? { learning: input.learning } : {}),
  };
}
