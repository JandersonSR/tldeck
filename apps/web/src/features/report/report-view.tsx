// Weekly report: deliveries, DORA, risks and signals, incidents, decisions and kaizen proposals.
// Process metrics only; the report never ranks people.
import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ClipboardCopy, Download, FileText, Lightbulb, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, Pill } from '@/components/common';
import { durDays, durOrDash, pct, Tile } from '@/features/metrics/shared';
import { LearningSection } from '@/features/learning/learning-section';
import { fetchWeeklyMarkdown, useAdoptProposal, useWeeklyReport, type FollowUpVerdict, type KaizenProposal, type WeeklyReport } from '@/hooks/use-report';
import { STATUS_META, type DeployStatus } from '@/lib/board-types';
import { dur, fmtDay } from '@/lib/format';
import { getLang, k, t } from '@/lib/i18n';

type Go = 'deploy' | 'metrics' | 'trace' | 'report';

const DAY = 86_400_000;
const shiftWeek = (week: string, n: number) => new Date(Date.parse(`${week}T00:00:00Z`) + n * 7 * DAY).toISOString().slice(0, 10);
/** Monday of the browser's current week (YYYY-MM-DD). */
function thisMonday(now = new Date()): string {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

const CATEGORY: Record<string, string> = {
  security: k('security'), tests: k('tests'), 'error-handling': k('error handling'), validation: k('validation'),
  performance: k('performance'), naming: k('naming and readability'),
};
const VERDICT: Record<FollowUpVerdict, { label: string; tone: 'success' | 'danger' | 'neutral' }> = {
  improved: { label: k('Improved'), tone: 'success' },
  worse: { label: k('Worse'), tone: 'danger' },
  same: { label: k('About the same'), tone: 'neutral' },
  unknown: { label: k('No data'), tone: 'neutral' },
};

const statusLabel = (s: string) => { const m = STATUS_META[s as DeployStatus]; return m ? t(m.label) : s; };
const metricValue = (unit: 'ms' | 'ratio' | 'count', n: number | null) => (n === null ? '—' : unit === 'ms' ? dur(n) : unit === 'ratio' ? pct(n) : String(n));

function proposalText(p: KaizenProposal): { title: string; detail: string } {
  const v = p.vars;
  if (p.kind === 'flow_bottleneck') {
    const status = statusLabel(String(v.status));
    return { title: t('Reduce time in "{status}"', { status }), detail: t('{prs} PRs spent a median of {hours} h in "{status}" this week, the longest wait in the flow.', { prs: v.prs ?? 0, hours: v.hours ?? 0, status }) };
  }
  if (p.kind === 'review_finding') {
    const category = CATEGORY[String(v.category)] ? t(CATEGORY[String(v.category)]!) : String(v.category);
    return { title: t('Prevent "{category}" findings in reviews', { category }), detail: t('{count} accepted review findings in the last 28 days were about "{category}".', { count: v.count ?? 0, category }) };
  }
  return {
    title: t('Stop the recurring incident: {title}', { title: String(v.title ?? '') }),
    detail: t('The same incident happened {count} times in 28 days.', { count: v.count ?? 0 }),
  };
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <div className="flex items-center justify-between border-b px-4 py-3"><h3 className="text-sm font-semibold">{title}</h3>{action}</div>
      <div className="p-4 text-sm">{children}</div>
    </section>
  );
}

const Empty = () => <p className="text-xs text-muted-foreground">{t('Nothing this week')}</p>;

function Delta({ cur, prev, lowerIsBetter = false }: { cur: number | null; prev: number | null; lowerIsBetter?: boolean }) {
  if (cur === null || prev === null || cur === prev) return null;
  const better = lowerIsBetter ? cur < prev : cur > prev;
  return <span className={better ? 'text-success' : 'text-danger'}>{cur > prev ? '▲' : '▼'}</span>;
}

function AdoptDialog({ proposal, week, open, onOpenChange }: { proposal: KaizenProposal; week: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const adopt = useAdoptProposal();
  const [owner, setOwner] = useState('');
  const [decideBy, setDecideBy] = useState(() => new Date(Date.now() + 14 * DAY).toISOString().slice(0, 10));
  const text = proposalText(proposal);
  const submit = () => adopt.mutate({ id: proposal.id, week, owner: owner.trim(), decideBy }, {
    onSuccess: () => { toast.success(t('Proposal added to the decision log')); onOpenChange(false); },
    onError: (e: Error) => toast.error(t('Could not adopt the proposal'), { description: e.message }),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Adopt as decision')}</DialogTitle>
          <DialogDescription>{text.title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="adopt-owner">{t('Owner')}</Label><Input id="adopt-owner" value={owner} maxLength={80} onChange={e => setOwner(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="adopt-by">{t('Decide by')}</Label><Input id="adopt-by" type="date" value={decideBy} onChange={e => setDecideBy(e.target.value)} /></div>
          <p className="text-xs text-muted-foreground">{t('The decision starts as proposed. Next week the report compares the metric with its current value.')}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
          <Button disabled={!owner.trim() || !decideBy || adopt.isPending} onClick={submit}>
            {adopt.isPending && <Loader2 className="animate-spin" />} {t('Adopt')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProposalCard({ proposal, week }: { proposal: KaizenProposal; week: string }) {
  const [open, setOpen] = useState(false);
  const text = proposalText(proposal);
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-start gap-2"><Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" /><p className="font-medium">{text.title}</p></div>
      <p className="text-xs text-muted-foreground">{text.detail}</p>
      <p className="text-xs text-muted-foreground">{t('Baseline')}: <span className="tabular-nums">{metricValue(proposal.unit, proposal.baseline)}</span></p>
      <div><Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t('Adopt as decision')}</Button></div>
      {open && <AdoptDialog proposal={proposal} week={week} open={open} onOpenChange={setOpen} />}
    </div>
  );
}

function Body({ r, goTo }: { r: WeeklyReport; goTo: (v: Go) => void }) {
  const { current: cur, previous: prev } = r.dora;
  const { risk, flow, ci, slo } = r.signals;
  const link = (to: Go, label: string) => <Button size="xs" variant="ghost" onClick={() => goTo(to)}>{label}</Button>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t('Deliveries')} value={String(cur.deploys)} sub={t('previous week: {n}', { n: prev.deploys })} />
        <Tile label={t('Lead time (median)')} value={durDays(cur.leadMedianMs)} sub={t('previous week: {v}', { v: durDays(prev.leadMedianMs) })} />
        <Tile label={t('Change failure rate')} value={pct(cur.changeFailureRate)} sub={t('previous week: {v}', { v: pct(prev.changeFailureRate) })} />
        <Tile label={t('Time to restore (median)')} value={durOrDash(cur.restoreMedianMs)} sub={t('previous week: {v}', { v: durOrDash(prev.restoreMedianMs) })} />
      </div>
      <p className="-mt-2 flex gap-2 text-[11px] text-muted-foreground">
        <Delta cur={cur.deploys} prev={prev.deploys} /> <Delta cur={cur.leadMedianMs} prev={prev.leadMedianMs} lowerIsBetter />
        <Delta cur={cur.changeFailureRate} prev={prev.changeFailureRate} lowerIsBetter /> <Delta cur={cur.restoreMedianMs} prev={prev.restoreMedianMs} lowerIsBetter />
      </p>

      <Section title={t('Deliveries of the week')}>
        {r.deliveries.length === 0 ? <Empty /> : (
          <ul className="space-y-1">{r.deliveries.map(d => (
            <li key={d.key} className="flex gap-2"><span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">{fmtDay(d.deployDate)}</span><span className="truncate">{d.title}</span></li>
          ))}</ul>
        )}
      </Section>

      <Section title={t('Risks and signals')} action={link('metrics', t('Open metrics'))}>
        <ul className="space-y-1.5">
          <li>{t('High-risk open PRs: {high} of {open}', { high: risk.high, open: risk.open })} {link('deploy', t('Open deploy'))}</li>
          <li>{t('Over the WIP limit: {n}', { n: flow.overLimit.length })} · {t('Stale PRs: {n}', { n: flow.stale.length })}</li>
          <li>{ci.configured ? t('CI failure rate: {rate} · reruns needed to pass: {n}', { rate: pct(ci.failureRate), n: ci.flakyRuns }) : t('CI health is not configured')}</li>
          <li>
            {slo.configured && slo.items.length
              ? slo.items.map(s => `${s.name}: ${s.consumed === null ? '—' : `${Math.round(s.consumed * 100)}%`}${s.freeze ? ` (${t('freeze')})` : ''}`).join(' · ')
              : t('SLOs are not configured')}
          </li>
        </ul>
      </Section>

      <Section title={t('Incidents')} action={link('trace', t('Open traceability'))}>
        <div className="grid gap-3 md:grid-cols-3">
          {([[t('Opened this week'), r.incidents.opened], [t('Resolved this week'), r.incidents.resolved], [t('Still open'), r.incidents.open]] as const).map(([label, list]) => (
            <div key={label}>
              <p className="mb-1 text-xs font-medium text-muted-foreground">{label} ({list.length})</p>
              {list.length === 0 ? <Empty /> : <ul className="space-y-1">{list.map(i => <li key={i.id} className="flex items-center gap-1.5"><Pill tone="neutral">{i.severity.toUpperCase()}</Pill><span className="truncate">{i.title}</span></li>)}</ul>}
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('Decisions')}>
        <p className="mb-2 text-xs text-muted-foreground">
          {t('{n} overdue · {soon} due in 7 days · {stale} stalled', { n: r.decisions.alerts.overdue, soon: r.decisions.alerts.dueSoon, stale: r.decisions.alerts.stale })}
        </p>
        {r.decisions.open.length === 0 ? <Empty /> : (
          <ul className="space-y-1">{r.decisions.open.map(d => (
            <li key={d.id} className="flex items-center gap-2">
              {d.overdue && <Pill tone="danger">{t('overdue')}</Pill>}<span className="truncate">{d.title}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{d.owner ?? ''}{d.decideBy ? ` · ${fmtDay(d.decideBy)}` : ''}</span>
            </li>
          ))}</ul>
        )}
      </Section>

      <Section title={t('Kaizen: proposals for next week')}>
        {r.proposals.length === 0 ? <p className="text-xs text-muted-foreground">{t('Not enough signal for a proposal this week.')}</p> : (
          <div className="grid gap-3 md:grid-cols-3">{r.proposals.map(p => <ProposalCard key={p.id} proposal={p} week={r.week} />)}</div>
        )}
      </Section>

      <LearningSection learning={r.learning} />

      {r.followups.length > 0 && (
        <Section title={t('Follow-up of adopted proposals')}>
          <ul className="space-y-1.5">{r.followups.map(f => (
            <li key={f.decisionId} className="flex flex-wrap items-center gap-2">
              <Pill tone={VERDICT[f.verdict].tone}>{t(VERDICT[f.verdict].label)}</Pill><span className="truncate">{f.title}</span>
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">{metricValue(f.unit, f.baseline)} → {metricValue(f.unit, f.current)}</span>
            </li>
          ))}</ul>
        </Section>
      )}
    </div>
  );
}

export function ReportView({ goTo }: { goTo: (view: Go) => void }) {
  const [week, setWeek] = useState<string | undefined>(undefined);
  const q = useWeeklyReport(week);
  const [busy, setBusy] = useState(false);
  const shown = q.data?.week ?? week;
  const isCurrent = !shown || shown >= thisMonday();

  const markdown = async () => (shown ? fetchWeeklyMarkdown(shown, getLang()) : '');
  const copy = async () => {
    setBusy(true);
    try { await navigator.clipboard.writeText(await markdown()); toast.success(t('Markdown copied')); }
    catch (e) { toast.error(t('Could not copy'), { description: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const download = async () => {
    setBusy(true);
    try {
      const url = URL.createObjectURL(new Blob([await markdown()], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = `weekly-${shown}.md`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { toast.error(t('Could not download'), { description: (e as Error).message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon-sm" variant="outline" aria-label={t('Previous week')} disabled={!shown} onClick={() => shown && setWeek(shiftWeek(shown, -1))}><ChevronLeft /></Button>
        <p className="min-w-40 text-center text-sm font-medium tabular-nums">{shown ? t('Week of {day}', { day: fmtDay(shown, true) }) : '…'}</p>
        <Button size="icon-sm" variant="outline" aria-label={t('Next week')} disabled={!shown || isCurrent}
          onClick={() => shown && setWeek(shiftWeek(shown, 1) >= thisMonday() ? undefined : shiftWeek(shown, 1))}><ChevronRight /></Button>
        <div className="flex gap-2 lg:ml-auto">
          <Button size="sm" variant="outline" disabled={busy || !q.data} onClick={() => void copy()}><ClipboardCopy /> {t('Copy markdown')}</Button>
          <Button size="sm" variant="outline" disabled={busy || !q.data} onClick={() => void download()}><Download /> {t('Download')}</Button>
        </div>
      </div>
      {q.isLoading && <div className="space-y-3">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {q.data && <Body r={q.data} goTo={goTo} />}
      {!q.isLoading && !q.data && !q.error && <div className="rounded-xl border border-dashed"><EmptyState icon={FileText} title={t('No report for this week')} description={t('The report is built from deliveries, incidents and decisions.')} /></div>}
    </div>
  );
}
