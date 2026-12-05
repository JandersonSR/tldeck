// Agent office: agents with a role, budget and ledger; only the owner commands them.
// Three blocks: what needs you, the agents (state, usage, precision) and the ledger of the latest runs.
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Briefcase, ExternalLink, Pause, Play } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, Mono, Pill, type Tone } from '@/components/common';
import {
  useOfficeAgents, useOfficeLedger, useOfficeNeeds, useOfficeQueue, usePauseAgent, usePauseAll, useResolveNeed,
  type AgentView, type LedgerItem, type LedgerStatus, type NeedItem, type OfficeLevel,
} from '@/hooks/use-office';
import { ago, fmtCost } from '@/lib/format';
import { k, t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { budgetPct, budgetTone, limitUntil, precisionLabel } from './office-format';

const LEVEL: Record<OfficeLevel, string> = { intern: k('Intern'), junior: k('Junior'), senior: k('Senior') };
const STATUS: Record<LedgerStatus, { label: string; tone: Tone }> = {
  queued: { label: k('queued'), tone: 'neutral' }, running: { label: k('running'), tone: 'info' }, answered: { label: k('answered'), tone: 'success' },
  andon: { label: k('andon'), tone: 'danger' }, failed: { label: k('failed'), tone: 'danger' }, refused: { label: k('refused'), tone: 'warning' },
};
const KIND: Record<NeedItem['kind'], string> = { andon: k('Andon'), budget: k('Budget'), proposal: k('Proposal'), limit: k('Usage limit') };
const BAR = { danger: 'bg-destructive', warning: 'bg-amber-500', success: 'bg-primary', neutral: 'bg-muted-foreground/40' } as const;
const isHttp = (u?: string): u is string => !!u && /^https?:\/\//.test(u);

function Usage({ label, text, pct }: { label: string; text: string; pct: number | null }) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground"><span>{label}</span><Mono>{text}</Mono></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn('h-full', BAR[budgetTone(pct)])} style={{ width: `${pct ?? 0}%` }} /></div>
    </div>
  );
}

/** Queue counts, the kill switch (with a confirmation) and the usage-limit badge. */
function QueueStrip() {
  const q = useOfficeQueue();
  const pauseAll = usePauseAll();
  const [confirm, setConfirm] = useState(false);
  if (!q.data) return null;
  const { counts, pausedAll, resumeAt, running } = q.data;
  const until = limitUntil(resumeAt, Date.now());
  const next = !pausedAll;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm">
      <Pill tone={counts.running > 0 ? 'info' : 'neutral'} title={running.map(r => `${r.agentId}: ${r.title}`).join('\n')}>{t('{n} running', { n: counts.running })}</Pill>
      <Pill>{t('{n} queued', { n: counts.queued })}</Pill>
      {pausedAll && <Pill tone="warning">{t('All paused')}</Pill>}
      {until && <Pill tone="warning">{t('limit until {time}', { time: until })}</Pill>}
      <Button size="sm" variant="outline" className="ml-auto" disabled={pauseAll.isPending} onClick={() => setConfirm(true)}>
        {next ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}{next ? t('Pause all') : t('Resume all')}
      </Button>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{next ? t('Pause the whole office?') : t('Resume the whole office?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {next
                ? t('No new run starts for any agent. Runs already in progress finish, and requests keep queueing.')
                : t('Queued requests start running again, within each agent budget.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => pauseAll.mutate(next)}>{next ? t('Pause all') : t('Resume all')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold">{title}{count !== undefined && <Pill>{count}</Pill>}</h2>
      {children}
    </section>
  );
}

function NeedRow({ n }: { n: NeedItem }) {
  const resolve = useResolveNeed();
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border p-3">
      <Pill tone={n.kind === 'andon' ? 'danger' : 'warning'}>{t(KIND[n.kind])}</Pill>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{n.title}</p>
        <p className="truncate text-xs text-muted-foreground"><Mono>{n.agentId}</Mono> · {ago(Date.parse(n.createdAt))}{n.detail ? ` · ${n.detail}` : ''}</p>
      </div>
      {isHttp(n.link) && <a href={n.link} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" title={t('Open')}><ExternalLink className="size-4" /></a>}
      <Button size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: n._id, resolution: 'done' })}>{t('Resolve')}</Button>
      <Button size="sm" variant="ghost" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: n._id, resolution: 'dismissed' })}>{t('Dismiss')}</Button>
    </li>
  );
}

function AgentCardView({ a }: { a: AgentView }) {
  const pause = usePauseAgent();
  return (
    <li className="space-y-3 rounded-md border p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{a.name}</p>
          <p className="truncate text-xs text-muted-foreground">{a.role} · <Mono>{a.id}</Mono></p>
        </div>
        <Pill tone={a.paused ? 'warning' : 'success'}>{a.paused ? t('paused') : t('active')}</Pill>
        <Pill>{t(LEVEL[a.level])}</Pill>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Usage label={t('Runs today')} text={`${a.runsToday}/${a.maxRunsDay}`} pct={budgetPct(a.runsToday, a.maxRunsDay)} />
        <Usage label={t('Spend this month')} text={`${fmtCost(a.usdMonth)} / ${fmtCost(a.maxUsdMonth)}`} pct={budgetPct(a.usdMonth, a.maxUsdMonth)} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{t('Precision')}: <Mono>{precisionLabel(a.precision, a.judged)}</Mono></span>
        <span>{t('Andon rate')}: <Mono>{a.andonRate === null ? '—' : `${Math.round(a.andonRate * 100)}%`}</Mono></span>
        {a.lastRunAt && <span>{t('Last run')}: {ago(Date.parse(a.lastRunAt))}</span>}
        {a.channels.length > 0 && <span className="truncate">{t('Channels')}: <Mono>{a.channels.join(', ')}</Mono></span>}
        <Button size="sm" variant="outline" className="ml-auto" disabled={pause.isPending} onClick={() => pause.mutate({ id: a.id, paused: !a.paused })}>
          {a.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}{a.paused ? t('Resume') : t('Pause')}
        </Button>
      </div>
    </li>
  );
}

function LedgerRow({ e }: { e: LedgerItem }) {
  const st = STATUS[e.status];
  return (
    <li className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm last:border-b-0">
      <Pill tone={st.tone}>{t(st.label)}</Pill>
      <Mono>{e.agentId}</Mono>
      <span className="min-w-0 flex-1 truncate">{e.titleMasked}</span>
      {e.feedback && <span title={e.feedback === 'up' ? t('Approved by you') : t('Rejected by you')}>{e.feedback === 'up' ? '👍' : '👎'}</span>}
      {e.costUsd > 0 && <Mono className="text-muted-foreground">{fmtCost(e.costUsd)}</Mono>}
      {isHttp(e.origin?.url) && <a href={e.origin.url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" title={t('Open')}><ExternalLink className="size-3.5" /></a>}
      <span className="text-xs text-muted-foreground">{ago(Date.parse(e.createdAt))}</span>
    </li>
  );
}

function Setup({ reason }: { reason?: string }) {
  return (
    <EmptyState
      icon={Briefcase}
      title={t('The office is off')}
      description={(
        <span className="block space-y-1">
          {reason && <span className="block">{reason}</span>}
          <span className="block">{t('1. Copy a card from docs/agent-office/agentes to office/local/agentes.')}</span>
          <span className="block">{t('2. Create office/local/mcp.json with the MCP servers the card uses.')}</span>
          <span className="block">{t('3. Set OFFICE_ENABLED=1 in .env and restart the deck.')}</span>
          <span className="block">{t('4. Run npm run doctor to check the setup.')}</span>
        </span>
      )}
    />
  );
}

export function OfficeView() {
  const agents = useOfficeAgents();
  const needs = useOfficeNeeds('open');
  const ledger = useOfficeLedger(100);

  if (agents.isLoading) return <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-40" /></div>;
  if (agents.error) return <EmptyState icon={Briefcase} title={t('Could not load the office')} description={(agents.error as Error).message} />;
  const data = agents.data;
  if (!data?.enabled) return <Setup reason={data?.reason} />;

  const needItems = needs.data?.items ?? [];
  const ledgerItems = ledger.data?.items ?? [];
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {data.state === 'error' && data.reason && <p className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{data.reason}</p>}
      <QueueStrip />
      <Section title={t('Needs you')} count={needItems.length}>
        {needItems.length === 0
          ? <p className="text-xs text-muted-foreground">{t('Nothing needs you right now.')}</p>
          : <ul className="space-y-2">{needItems.map(n => <NeedRow key={n._id} n={n} />)}</ul>}
      </Section>
      <Section title={t('Agents')} count={data.agents.length}>
        {data.agents.length === 0 && <p className="text-xs text-muted-foreground">{t('No agent card loaded.')}</p>}
        <ul className="space-y-2">{data.agents.map(a => <AgentCardView key={a.id} a={a} />)}</ul>
        {data.errors.length > 0 && (
          <ul className="space-y-1 text-xs text-destructive">{data.errors.map((e, i) => <li key={i}>{e.file ? `${e.file}: ` : ''}{e.error}</li>)}</ul>
        )}
      </Section>
      <Section title={t('Ledger')} count={ledgerItems.length}>
        {ledgerItems.length === 0
          ? <p className="text-xs text-muted-foreground">{t('No runs yet.')}</p>
          : <ul className="rounded-md border">{ledgerItems.map(e => <LedgerRow key={e._id} e={e} />)}</ul>}
      </Section>
    </div>
  );
}
