// Traceability: follow an issue to its PRs, deploy, incidents and decisions, or an incident back to its suspect PRs.
// Process view: it shows changes and systems, never ranks people.
import { useState, type FormEvent } from 'react';
import { ExternalLink, Waypoints } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState, Mono, Pill, type Tone } from '@/components/common';
import { useIncidents } from '@/hooks/use-staff';
import {
  useAreas, useIncidentTrace, useIssueTrace, useMarkCause, type SuspectReason, type TraceEvent, type TraceKind, type TraceSuspect,
} from '@/hooks/use-trace';
import { k, locale, t } from '@/lib/i18n';
import { usePref } from '@/lib/prefs';

type Tab = 'issue' | 'incident' | 'areas';

const KIND_LABEL: Record<TraceKind, string> = {
  issue: k('Issue'), pr: k('Pull request'), deploy: k('Deploy'), incident: k('Incident'),
  lesson: k('Lesson learned'), action: k('Action item'), decision: k('Decision'), suspect: k('Suspect PR'),
};
const KIND_TONE: Record<TraceKind, Tone> = {
  issue: 'neutral', pr: 'info', deploy: 'info', incident: 'danger', lesson: 'warning', action: 'warning', decision: 'success', suspect: 'warning',
};
const REASON_LABEL: Record<SuspectReason, string> = {
  production_base: k('merged into a production branch'), high_risk: k('high risk score'),
  closest: k('closest merge before the incident'), window: k('merged inside the window'),
};

const when = (iso: string) => new Date(iso).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });

function Timeline({ events }: { events: TraceEvent[] }) {
  if (!events.length) return <EmptyState icon={Waypoints} title={t('Nothing to show')} />;
  return (
    <ol className="space-y-3 border-l pl-4">
      {events.map((e, i) => (
        <li key={`${e.at}-${e.kind}-${i}`} className="relative">
          <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-border" />
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Pill tone={KIND_TONE[e.kind]}>{t(KIND_LABEL[e.kind])}</Pill>
            <span>{when(e.at)}</span>
            {e.detail && <Mono>{e.detail}</Mono>}
          </div>
          <div className="mt-0.5 text-sm">
            {e.url
              ? <a href={e.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">{e.title}<ExternalLink className="size-3" /></a>
              : e.title}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Loading() { return <Skeleton className="h-32 w-full" />; }

function IssueTab() {
  const [draft, setDraft] = useState('');
  const [ref, setRef] = usePref<string>('trace.issue', '');
  const q = useIssueTrace(ref);
  const submit = (e: FormEvent) => { e.preventDefault(); setRef(draft.trim()); };
  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="flex gap-2">
        <Input value={draft} onChange={e => setDraft(e.target.value)} placeholder={t('Issue URL, reference or PR URL')} className="max-w-xl" />
        <Button type="submit" disabled={!draft.trim()}>{t('Trace')}</Button>
      </form>
      {!ref && <EmptyState icon={Waypoints} title={t('Trace an issue')} description={t('Paste an issue URL, its reference or one of its PR URLs.')} />}
      {ref && q.isLoading && <Loading />}
      {ref && q.data && !q.data.found && <EmptyState icon={Waypoints} title={t('Issue not found')} description={t('Only issues tracked on the deploy board can be traced.')} />}
      {q.data?.found && (
        <div className="space-y-3">
          <div className="text-sm font-medium">{q.data.issue?.title}</div>
          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <span>{t('{n} PRs', { n: q.data.prs.length })}</span>
            <span>{t('{n} deploys', { n: q.data.deploys.length })}</span>
            <span>{t('{n} incidents', { n: q.data.incidents.length })}</span>
            <span>{t('{n} decisions', { n: q.data.decisions.length })}</span>
          </div>
          <Timeline events={q.data.timeline} />
        </div>
      )}
    </div>
  );
}

function SuspectRow({ s, onMark, busy }: { s: TraceSuspect; onMark: () => void; busy: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
      <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">{s.title}<ExternalLink className="size-3" /></a>
      <Mono>{s.repo}</Mono>
      <span className="text-xs text-muted-foreground">{t('{h} h before', { h: s.hoursBefore })} · {t(REASON_LABEL[s.reason])}</span>
      {s.confirmed
        ? <Pill tone="danger">{t('Confirmed cause')}</Pill>
        : <Button size="sm" variant="outline" disabled={busy} onClick={onMark}>{t('Mark as cause')}</Button>}
    </li>
  );
}

function IncidentTab() {
  const list = useIncidents();
  const [id, setId] = usePref<string>('trace.incident', '');
  const q = useIncidentTrace(id);
  const mark = useMarkCause();
  const items = list.data?.items ?? [];
  const causeUrls = q.data?.causes.map(c => c.url) ?? [];
  return (
    <div className="space-y-4">
      <select
        value={id} onChange={e => setId(e.target.value)} aria-label={t('Incident')}
        className="h-8 w-full max-w-xl rounded-md border bg-background px-2 text-sm"
      >
        <option value="">{t('Choose an incident')}</option>
        {items.map(i => <option key={i._id} value={i._id}>{`${i.severity.toUpperCase()} · ${i.title}`}</option>)}
      </select>
      {!id && <EmptyState icon={Waypoints} title={t('Trace an incident')} description={t('Pick an incident to see the PRs merged shortly before it.')} />}
      {id && q.isLoading && <Loading />}
      {id && q.isError && <EmptyState icon={Waypoints} title={t('Incident not found')} />}
      {q.data?.found && (
        <div className="space-y-4">
          <div>
            <div className="mb-2 text-sm font-medium">{t('Suspect PRs')}</div>
            {q.data.suspects.length
              ? <ul className="space-y-2">{q.data.suspects.map(s => (
                <SuspectRow key={s.url} s={s} busy={mark.isPending} onMark={() => mark.mutate({ id, causeChanges: [...causeUrls, s.url] })} />
              ))}</ul>
              : <p className="text-xs text-muted-foreground">{t('No PR merged in the window before this incident.')}</p>}
          </div>
          {q.data.infraSuspects.length > 0 && (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {q.data.infraSuspects.map(s => <li key={s.at}>{t('Deploy right before the alert')}: {s.title} · {when(s.at)}</li>)}
            </ul>
          )}
          <Timeline events={q.data.timeline} />
        </div>
      )}
    </div>
  );
}

function AreasTab() {
  const [repo, setRepo] = useState('');
  const [days, setDays] = usePref<string>('trace.days', '90');
  const q = useAreas(repo.trim(), Number(days));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input value={repo} onChange={e => setRepo(e.target.value)} placeholder={t('org/repo (optional)')} className="max-w-xs" />
        <select value={days} onChange={e => setDays(e.target.value)} aria-label={t('Period')} className="h-8 rounded-md border bg-background px-2 text-sm">
          {[30, 90, 180, 365].map(d => <option key={d} value={String(d)}>{t('{n} days', { n: d })}</option>)}
        </select>
      </div>
      {q.isLoading && <Loading />}
      {q.data && !q.data.items.length && <EmptyState icon={Waypoints} title={t('No incident causes in this period')} description={t('Mark the PRs that caused an incident to see which areas concentrate them.')} />}
      {q.data && q.data.items.length > 0 && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr><th className="py-1">{t('Repository')}</th><th>{t('Area')}</th><th>{t('Incidents')}</th><th>{t('PRs')}</th><th>{t('Last')}</th></tr>
          </thead>
          <tbody>
            {q.data.items.map(a => (
              <tr key={`${a.repo}:${a.area ?? ''}`} className="border-t">
                <td className="py-1"><Mono>{a.repo}</Mono></td>
                <td>{a.area ? <Mono>{a.area}</Mono> : <span className="text-muted-foreground">{t('unknown')}</span>}</td>
                <td>{a.incidents}</td><td>{a.prs}</td><td className="text-xs text-muted-foreground">{when(a.lastAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function TraceView() {
  const [tab, setTab] = usePref<Tab>('trace.tab', 'issue');
  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={v => setTab(v as Tab)}>
        <TabsList>
          <TabsTrigger value="issue">{t('Issue')}</TabsTrigger>
          <TabsTrigger value="incident">{t('Incident')}</TabsTrigger>
          <TabsTrigger value="areas">{t('Areas')}</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'issue' && <IssueTab />}
      {tab === 'incident' && <IncidentTab />}
      {tab === 'areas' && <AreasTab />}
    </div>
  );
}
