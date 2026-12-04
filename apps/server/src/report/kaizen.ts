// Kaizen: up to 3 improvement proposals per week, from process signals only (never people).
// 1. flow_bottleneck: the status where the week's PRs spent the most time.
// 2. review_finding: the most recurrent category among the AI review findings the Tech Lead accepted (28 days).
// 3. recurring_incident: the incident that came back 2+ times in 28 days.
import { createHash } from 'node:crypto';
import { pick, type ContentLang } from '../domain/lang.js';
import { median } from '../domain/team-metrics.js';
import { weekBounds } from './week.js';

type When = Date | string;
const ms = (w: When | null | undefined): number => (w ? new Date(w).getTime() : NaN);
const DAY = 86_400_000;
const WINDOW_DAYS = 28;

export type KaizenKind = 'flow_bottleneck' | 'review_finding' | 'recurring_incident';
export type KaizenUnit = 'ms' | 'ratio' | 'count';
export const REVIEW_CATEGORIES = ['security', 'tests', 'error-handling', 'validation', 'performance', 'naming', 'other'] as const;
export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number];

export interface KaizenProposal {
  id: string; kind: KaizenKind; key: string;
  /** What is measured: `flow:<status>` | `review:<category>` | `incident:<group>`. Lower is better. */
  metric: string; baseline: number | null; unit: KaizenUnit;
  /** Sample behind the number (PRs, findings or occurrences). */
  evidence: number;
  vars: Record<string, string | number>;
}

export interface KzPr {
  url: string; state: 'open' | 'closed' | 'merged'; mergedAt?: When | null | undefined;
  statusHistory?: Array<{ status: string; enteredAt: When; leftAt: When | null }> | undefined;
}
export interface KzRun { startedAt: When; findings: Array<{ severity: string; title: string }>; decisions?: Array<'accepted' | 'rejected' | null> | undefined }
export interface KzIncident { title: string; services?: string[] | undefined; alertFingerprint?: string | undefined; startedAt: When }
export interface KaizenInput { week: string; tzOffsetMin?: number; prs: KzPr[]; runs: KzRun[]; incidents: KzIncident[] }

const DONE = new Set(['merged', 'production']);
const sha = (s: string) => createHash('sha1').update(s).digest('hex');
const proposalId = (kind: KaizenKind, key: string, week: string) => sha(`${kind}|${key}|${week}`);

const CATEGORY_RULES: Array<[ReviewCategory, RegExp]> = [
  ['security', /secur|auth|secret|token|password|credential|inject|xss|csrf|sanitiz|vulnerab|permiss|cors|seguran|senha|segredo/i],
  ['tests', /\btests?\b|coverage|\bspec\b|mock|assert|teste|cobertura/i],
  ['error-handling', /error|exception|catch|throw|retry|timeout|fail|null|undefined|erro|exce[cç]/i],
  ['validation', /validat|schema|input|parse|bounds|valida/i],
  ['performance', /perform|slow|n\+1|cache|memory|leak|latency|index|loop|lento|desempenho/i],
  ['naming', /nam(e|ing)|rename|typo|readab|style|nome|nomenclat/i],
];
export const classifyFinding = (title: string): ReviewCategory => CATEGORY_RULES.find(([, re]) => re.test(title))?.[0] ?? 'other';
const SEVERITY_WEIGHT: Record<string, number> = { blocker: 5, high: 4, medium: 3, low: 2, note: 1 };

/** Time per non-final status of each PR, clipped to [from, to). Median per PR, per status. */
function flowByStatus(prs: KzPr[], from: number, to: number): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const pr of prs) {
    const per = new Map<string, number>();
    for (const e of pr.statusHistory ?? []) {
      if (DONE.has(e.status)) continue;
      const a = Math.max(ms(e.enteredAt), from);
      const b = Math.min(Number.isFinite(ms(e.leftAt)) ? ms(e.leftAt) : to, to);
      if (Number.isFinite(a) && b > a) per.set(e.status, (per.get(e.status) ?? 0) + (b - a));
    }
    for (const [s, v] of per) out.set(s, [...(out.get(s) ?? []), v]);
  }
  return out;
}

const normTitle = (t: string) => t.toLowerCase().replace(/[^a-zà-ú\s]+/g, ' ').replace(/\s+/g, ' ').trim();
const incidentGroup = (i: KzIncident): string => sha(i.alertFingerprint ? `fp:${i.alertFingerprint}` : `t:${[...(i.services ?? [])].sort().join(',')}|${normTitle(i.title)}`).slice(0, 12);

interface Ctx { from: number; to: number; since28: number }
function ctx(input: KaizenInput): Ctx {
  const { start, end } = weekBounds(input.week, input.tzOffsetMin ?? 0);
  return { from: start, to: end, since28: end - WINDOW_DAYS * DAY };
}

function acceptedByCategory(runs: KzRun[], c: Ctx): Map<ReviewCategory, { count: number; weight: number }> {
  const m = new Map<ReviewCategory, { count: number; weight: number }>();
  for (const r of runs) {
    const at = ms(r.startedAt);
    if (!(at >= c.since28 && at < c.to)) continue;
    r.findings.forEach((f, i) => {
      if (r.decisions?.[i] !== 'accepted') return;
      const cat = classifyFinding(f.title);
      const cur = m.get(cat) ?? { count: 0, weight: 0 };
      m.set(cat, { count: cur.count + 1, weight: cur.weight + (SEVERITY_WEIGHT[f.severity] ?? 1) });
    });
  }
  return m;
}

function incidentGroups(incidents: KzIncident[], c: Ctx): Map<string, KzIncident[]> {
  const m = new Map<string, KzIncident[]>();
  for (const i of incidents) {
    const at = ms(i.startedAt);
    if (!(at >= c.since28 && at < c.to)) continue;
    const g = incidentGroup(i);
    m.set(g, [...(m.get(g) ?? []), i]);
  }
  return m;
}

export function kaizenProposals(input: KaizenInput): KaizenProposal[] {
  const c = ctx(input);
  const out: KaizenProposal[] = [];

  const flow = [...flowByStatus(input.prs, c.from, c.to)].filter(([, v]) => v.length >= 3)
    .map(([status, v]) => ({ status, total: v.reduce((a, b) => a + b, 0), med: median(v)!, n: v.length }))
    .sort((a, b) => b.total - a.total || a.status.localeCompare(b.status))[0];
  if (flow) {
    out.push({
      id: proposalId('flow_bottleneck', flow.status, input.week), kind: 'flow_bottleneck', key: flow.status,
      metric: `flow:${flow.status}`, baseline: Math.round(flow.med), unit: 'ms', evidence: flow.n,
      vars: { status: flow.status, hours: Math.round((flow.med / 3_600_000) * 10) / 10, prs: flow.n },
    });
  }

  const cat = [...acceptedByCategory(input.runs, c)].filter(([k, v]) => k !== 'other' && v.count >= 3)
    .sort((a, b) => b[1].count - a[1].count || b[1].weight - a[1].weight || a[0].localeCompare(b[0]))[0];
  if (cat) {
    out.push({
      id: proposalId('review_finding', cat[0], input.week), kind: 'review_finding', key: cat[0],
      metric: `review:${cat[0]}`, baseline: cat[1].count, unit: 'count', evidence: cat[1].count,
      vars: { category: cat[0], count: cat[1].count },
    });
  }

  const inc = [...incidentGroups(input.incidents, c)].filter(([, l]) => l.length >= 2)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
  if (inc) {
    const latest = [...inc[1]].sort((a, b) => ms(b.startedAt) - ms(a.startedAt))[0]!;
    out.push({
      id: proposalId('recurring_incident', inc[0], input.week), kind: 'recurring_incident', key: inc[0],
      metric: `incident:${inc[0]}`, baseline: inc[1].length, unit: 'count', evidence: inc[1].length,
      vars: { title: latest.title, count: inc[1].length, services: (latest.services ?? []).join(', ') },
    });
  }
  return out.slice(0, 3);
}

/** Current value of a proposal metric, for the follow-up. Null when it cannot be measured. */
export function measureMetric(metric: string, input: KaizenInput): number | null {
  const c = ctx(input);
  const [kind, key = ''] = [metric.slice(0, metric.indexOf(':')), metric.slice(metric.indexOf(':') + 1)];
  if (kind === 'flow') {
    const v = flowByStatus(input.prs, c.from, c.to).get(key);
    return v?.length ? Math.round(median(v)!) : 0;
  }
  if (kind === 'review') return acceptedByCategory(input.runs, c).get(key as ReviewCategory)?.count ?? 0;
  if (kind === 'incident') return incidentGroups(input.incidents, c).get(key)?.length ?? 0;
  return null;
}

export type FollowUpVerdict = 'improved' | 'worse' | 'same' | 'unknown';
export const FOLLOWUP_TOLERANCE = 0.1;

/** Lower is better for every kaizen metric. Within ±10% of the baseline counts as the same. */
export function followUpVerdict(baseline: number | null, current: number | null): FollowUpVerdict {
  if (baseline === null || current === null) return 'unknown';
  if (baseline === 0) return current === 0 ? 'same' : 'worse';
  const rel = (current - baseline) / baseline;
  if (Math.abs(rel) <= FOLLOWUP_TOLERANCE) return 'same';
  return rel < 0 ? 'improved' : 'worse';
}

const STATUS_PT: Record<string, string> = {
  review_queue: 'fila de review', rcs: 'mudanças solicitadas', re_review: 'novo review', waiting_approves: 'aguardando aprovações',
  approved: 'aprovado', draft: 'rascunho',
};
const CATEGORY_PT: Record<ReviewCategory, string> = {
  security: 'segurança', tests: 'testes', 'error-handling': 'tratamento de erros', validation: 'validação',
  performance: 'desempenho', naming: 'nomes e legibilidade', other: 'outros',
};

/** Text of a proposal in the content language (decision title, markdown). Free text only from already-masked incident titles. */
export function proposalText(p: KaizenProposal, lang: ContentLang): { title: string; detail: string } {
  const v = p.vars;
  if (p.kind === 'flow_bottleneck') {
    const st = String(v.status);
    return {
      title: pick(lang, `Reduce time in "${st}"`, `Reduzir o tempo em "${STATUS_PT[st] ?? st}"`),
      detail: pick(lang, `${v.prs} PRs spent a median of ${v.hours} h in "${st}" this week, the longest wait in the flow.`,
        `${v.prs} PRs ficaram em mediana ${v.hours} h em "${STATUS_PT[st] ?? st}" nesta semana, a maior espera do fluxo.`),
    };
  }
  if (p.kind === 'review_finding') {
    const cat = v.category as ReviewCategory;
    return {
      title: pick(lang, `Prevent "${cat}" findings in reviews`, `Evitar achados de "${CATEGORY_PT[cat] ?? cat}" nos reviews`),
      detail: pick(lang, `${v.count} accepted review findings in the last 28 days were about "${cat}".`,
        `${v.count} achados de review aceitos nos últimos 28 dias eram sobre "${CATEGORY_PT[cat] ?? cat}".`),
    };
  }
  return {
    title: pick(lang, `Stop the recurring incident: ${v.title}`, `Eliminar o incidente recorrente: ${v.title}`),
    detail: pick(lang, `The same incident happened ${v.count} times in 28 days${v.services ? ` (${v.services})` : ''}.`,
      `O mesmo incidente aconteceu ${v.count} vezes em 28 dias${v.services ? ` (${v.services})` : ''}.`),
  };
}
