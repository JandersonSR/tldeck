// "CI health" tab of Metrics: GitHub Actions per workflow (process signal, never per person).
import { RefreshCw, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, Mono, Pill } from '@/components/common';
import { useCi, useRefreshCi } from '@/hooks/use-ci';
import { t } from '@/lib/i18n';
import { durOrDash, pct, Tile } from './shared';

export function CiHealthView() {
  const q = useCi();
  const refresh = useRefreshCi();
  const d = q.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">{t('GitHub Actions runs of the last days, per workflow. Read-only.')}</p>
        {d?.configured && (
          <Button size="xs" variant="outline" className="lg:ml-auto" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
            <RefreshCw className={refresh.isPending ? 'animate-spin' : ''} /> {t('Refresh')}
          </Button>
        )}
      </div>

      {q.isLoading && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {d && !d.configured && (
        <div className="rounded-xl border border-dashed"><EmptyState icon={Workflow} title={t('GitHub not configured')} description={t('CI health reads GitHub Actions runs. Set GITHUB_TOKEN or sign in with gh.')} /></div>
      )}
      {d?.configured && d.workflows === 0 && (
        <div className="rounded-xl border border-dashed"><EmptyState icon={Workflow} title={t('No workflow runs found')} description={t('Set CI_REPOS, or track some PRs so the deck can find the repositories.')} /></div>
      )}
      {d?.configured && d.workflows > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label={t('Failure rate')} value={pct(d.failureRate)} sub={t('{n} workflows', { n: d.workflows })} />
            <Tile label={t('Reruns to pass')} value={String(d.flakyRuns)} sub={t('Successful runs after a retry')} />
            <Tile label={t('Duration p85')} value={durOrDash(d.p85DurationMs)} />
            <Tile label={t('Repositories')} value={String(d.repos.length)} />
          </div>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{t('Workflow')}</th>
                  <th className="px-3 py-2 font-medium">{t('Runs')}</th>
                  <th className="px-3 py-2 font-medium">{t('Failure rate')}</th>
                  <th className="px-3 py-2 font-medium">{t('Reruns to pass')}</th>
                  <th className="px-3 py-2 font-medium">{t('Duration p50 / p85')}</th>
                  <th className="px-3 py-2 font-medium">{t('Queue p50 / p85')}</th>
                </tr>
              </thead>
              <tbody>
                {[...d.workflowStats].sort((a, b) => (b.failureRate ?? -1) - (a.failureRate ?? -1) || a.workflow.localeCompare(b.workflow)).map(w => (
                  <tr key={`${w.repo}:${w.workflowId}`} className="border-b last:border-0">
                    <td className="px-3 py-2"><span className="font-medium">{w.workflow}</span> <Mono className="text-muted-foreground">{w.repo}</Mono></td>
                    <td className="px-3 py-2 tabular-nums">{w.runs}</td>
                    <td className="px-3 py-2">{w.failureRate === null ? '—' : <Pill tone={w.failureRate >= 0.2 ? 'danger' : w.failureRate > 0 ? 'warning' : 'success'}>{pct(w.failureRate)}</Pill>}</td>
                    <td className="px-3 py-2 tabular-nums">{w.flakyRuns}</td>
                    <td className="px-3 py-2 tabular-nums">{durOrDash(w.p50DurationMs)} / {durOrDash(w.p85DurationMs)}</td>
                    <td className="px-3 py-2 tabular-nums">{durOrDash(w.p50QueueMs)} / {durOrDash(w.p85QueueMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {d?.errors.map(e => <p key={e} className="text-xs text-danger">{e}</p>)}
    </div>
  );
}
