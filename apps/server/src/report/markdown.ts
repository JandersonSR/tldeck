// Weekly report in Markdown, ready to paste into a doc or a chat (pattern L of domain/incidents.ts).
import type { ContentLang } from '../domain/lang.js';
import { learningMarkdown } from '../learning/markdown.js';
import { proposalText } from './kaizen.js';
import type { DoraBrief, WeeklyReport } from './build.js';

const L = {
  'pt-BR': {
    title: 'Relatório semanal', week: 'Semana', deliveries: 'Entregas', none: '_nenhum_', dora: 'DORA', metric: 'Métrica', now: 'Esta semana', prev: 'Anterior',
    deploys: 'Entregas em produção', lead: 'Lead time (mediana)', cfr: 'Taxa de falha de mudança', restore: 'Tempo de restauração (mediana)',
    risks: 'Riscos e sinais', riskOpen: 'PRs abertos com risco alto', flow: 'Fluxo', over: 'acima do limite de WIP', stale: 'PRs parados',
    ci: 'CI', ciRate: 'taxa de falha', flaky: 'reexecuções para passar', slo: 'SLOs', notConfigured: '_não configurado_', burn: 'consumido',
    incidents: 'Incidentes', opened: 'Abertos na semana', resolved: 'Resolvidos na semana', stillOpen: 'Ainda abertos', decisions: 'Decisões',
    overdue: 'atrasadas', dueSoon: 'vencem em 7 dias', stalled: 'paradas', openList: 'Em aberto', owner: 'responsável', by: 'prazo',
    kaizen: 'Kaizen: propostas', followup: 'Acompanhamento das decisões kaizen', from: 'de', to: 'para',
    v: { improved: 'melhorou', worse: 'piorou', same: 'igual', unknown: 'sem dado' }, footer: '_Métricas de processo, nunca de pessoas._',
  },
  en: {
    title: 'Weekly report', week: 'Week', deliveries: 'Deliveries', none: '_none_', dora: 'DORA', metric: 'Metric', now: 'This week', prev: 'Previous',
    deploys: 'Production deliveries', lead: 'Lead time (median)', cfr: 'Change failure rate', restore: 'Time to restore (median)',
    risks: 'Risks and signals', riskOpen: 'Open high-risk PRs', flow: 'Flow', over: 'over the WIP limit', stale: 'stale PRs',
    ci: 'CI', ciRate: 'failure rate', flaky: 'reruns needed to pass', slo: 'SLOs', notConfigured: '_not configured_', burn: 'consumed',
    incidents: 'Incidents', opened: 'Opened this week', resolved: 'Resolved this week', stillOpen: 'Still open', decisions: 'Decisions',
    overdue: 'overdue', dueSoon: 'due in 7 days', stalled: 'stalled', openList: 'Open', owner: 'owner', by: 'decide by',
    kaizen: 'Kaizen: proposals', followup: 'Follow-up of kaizen decisions', from: 'from', to: 'to',
    v: { improved: 'improved', worse: 'worse', same: 'same', unknown: 'no data' }, footer: '_Process metrics, never people metrics._',
  },
} as const;

const hours = (ms: number | null) => (ms === null ? '—' : ms < 3_600_000 * 48 ? `${Math.round((ms / 3_600_000) * 10) / 10} h` : `${Math.round((ms / 86_400_000) * 10) / 10} d`);
const pct = (r: number | null) => (r === null ? '—' : `${Math.round(r * 100)}%`);
const row = (cells: Array<string | number>) => `| ${cells.join(' | ')} |`;

export function weeklyMarkdown(r: WeeklyReport, lang: ContentLang = 'en'): string {
  const t = L[lang];
  const list = (xs: string[]) => (xs.length ? xs.map(x => `- ${x}`).join('\n') : t.none);
  const cur: DoraBrief = r.dora.current;
  const prev: DoraBrief = r.dora.previous;
  const { risk, flow, ci, slo } = r.signals;
  const inc = (i: { title: string; severity: string }) => `${i.severity.toUpperCase()} ${i.title}`;
  const fmtVal = (u: 'ms' | 'ratio' | 'count', n: number | null) => (n === null ? '—' : u === 'ms' ? hours(n) : u === 'ratio' ? pct(n) : String(n));

  return [
    `# ${t.title}`,
    `${t.week}: ${r.week} → ${r.weekEnd}`,
    `## ${t.deliveries}\n\n${list(r.deliveries.map(d => `${d.deployDate} ${d.title}`))}`,
    [
      `## ${t.dora}`, '',
      row([t.metric, t.now, t.prev]), row(['---', '---', '---']),
      row([t.deploys, cur.deploys, prev.deploys]),
      row([t.lead, hours(cur.leadMedianMs), hours(prev.leadMedianMs)]),
      row([t.cfr, pct(cur.changeFailureRate), pct(prev.changeFailureRate)]),
      row([t.restore, hours(cur.restoreMedianMs), hours(prev.restoreMedianMs)]),
    ].join('\n'),
    [
      `## ${t.risks}`, '',
      `- ${t.riskOpen}: ${risk.high}/${risk.open}`,
      `- ${t.flow}: ${flow.overLimit.length} ${t.over}, ${flow.stale.length} ${t.stale}`,
      `- ${t.ci}: ${ci.configured ? `${t.ciRate} ${pct(ci.failureRate)}, ${ci.flakyRuns} ${t.flaky}` : t.notConfigured}`,
      `- ${t.slo}: ${slo.configured && slo.items.length ? slo.items.map(s => `${s.name} (${t.burn} ${s.consumed === null ? '—' : `${Math.round(s.consumed * 100)}%`})`).join('; ') : t.notConfigured}`,
    ].join('\n'),
    `## ${t.incidents}\n\n**${t.opened}**\n${list(r.incidents.opened.map(inc))}\n\n**${t.resolved}**\n${list(r.incidents.resolved.map(inc))}\n\n**${t.stillOpen}**\n${list(r.incidents.open.map(inc))}`,
    [
      `## ${t.decisions}`, '',
      `${r.decisions.alerts.overdue} ${t.overdue} · ${r.decisions.alerts.dueSoon} ${t.dueSoon} · ${r.decisions.alerts.stale} ${t.stalled}`, '',
      `**${t.openList}**`,
      list(r.decisions.open.map(d => `${d.title}${d.owner ? ` — ${t.owner}: ${d.owner}` : ''}${d.decideBy ? ` — ${t.by}: ${d.decideBy}` : ''}${d.overdue ? ` (${t.overdue})` : ''}`)),
    ].join('\n'),
    `## ${t.kaizen}\n\n${list(r.proposals.map(p => { const x = proposalText(p, lang); return `**${x.title}**. ${x.detail}`; }))}`,
    r.followups.length
      ? `## ${t.followup}\n\n${list(r.followups.map(f => `${f.title}: ${fmtVal(f.unit, f.baseline)} → ${fmtVal(f.unit, f.current)} (${t.v[f.verdict]})`))}`
      : '',
    learningMarkdown(r.learning, lang),
    t.footer,
  ].filter(Boolean).join('\n\n') + '\n';
}
