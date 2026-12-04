// Dependency and secret-scanning health per repo (GitHub, read-only counts).
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, Mono, Pill } from '@/components/common';
import { useDeps, useRefreshDeps, type DepsRepoHealth } from '@/hooks/use-deps';
import { t } from '@/lib/i18n';

const reasonText = (reason?: string) => (reason === 'no_permission_or_disabled'
  ? t('Token lacks permission or the feature is disabled')
  : reason === 'disabled_or_not_found' ? t('Feature disabled or repository not found') : reason ?? '');

function Unavailable({ reason }: { reason?: string }) {
  return <Pill title={reasonText(reason)}>{t('not available')}</Pill>;
}

function Severity({ d }: { d: DepsRepoHealth['dependabot'] }) {
  if (d.state !== 'ok') return <Unavailable reason={d.reason} />;
  const { critical, high, medium, low } = d.counts;
  if (critical + high + medium + low === 0) return <Pill tone="success">{t('None')}</Pill>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {critical > 0 && <Pill tone="danger">{t('{n} critical', { n: critical })}</Pill>}
      {high > 0 && <Pill tone="danger">{t('{n} high', { n: high })}</Pill>}
      {medium > 0 && <Pill tone="warning">{t('{n} medium', { n: medium })}</Pill>}
      {low > 0 && <Pill>{t('{n} low', { n: low })}</Pill>}
      {d.truncated && <span className="text-xs text-muted-foreground">{t('first 100 only')}</span>}
    </span>
  );
}

export function DepsPanel() {
  const q = useDeps();
  const refresh = useRefreshDeps();
  const d = q.data;
  const staleDays = d?.releaseStaleDays ?? 180;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">{t('Read-only counts. Secret values are never read.')}</p>
        {d?.summary.configured && (
          <Button size="xs" variant="outline" className="lg:ml-auto" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
            <RefreshCw className={refresh.isPending ? 'animate-spin' : ''} /> {t('Refresh')}
          </Button>
        )}
      </div>

      {q.isLoading && <Skeleton className="h-32" />}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {d && !d.summary.configured && (
        <div className="rounded-xl border border-dashed"><EmptyState icon={ShieldAlert} title={t('GitHub not configured')} description={t('Dependency health reads Dependabot and secret scanning alerts. Set GITHUB_TOKEN or sign in with gh.')} /></div>
      )}
      {d?.summary.configured && d.repos.length === 0 && (
        <div className="rounded-xl border border-dashed"><EmptyState icon={ShieldAlert} title={t('No repositories checked yet')} description={t('Add repositories to the service catalog, set CI_REPOS, or track some PRs. The first read can take a moment.')} /></div>
      )}
      {d && d.repos.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">{t('Repository')}</th>
                <th className="px-3 py-2 font-medium">{t('Dependency alerts')}</th>
                <th className="px-3 py-2 font-medium">{t('Secret alerts')}</th>
                <th className="px-3 py-2 font-medium">{t('Last release')}</th>
                <th className="px-3 py-2 font-medium">{t('Update PRs')}</th>
              </tr>
            </thead>
            <tbody>
              {d.repos.map(r => {
                const f = r.freshness;
                const stale = f.daysSinceRelease !== null && f.daysSinceRelease > staleDays;
                return (
                  <tr key={r.repo} className="border-b last:border-0">
                    <td className="px-3 py-2"><Mono>{r.repo}</Mono></td>
                    <td className="px-3 py-2"><Severity d={r.dependabot} /></td>
                    <td className="px-3 py-2">
                      {r.secrets.state !== 'ok' ? <Unavailable reason={r.secrets.reason} />
                        : r.secrets.open > 0 ? <Pill tone="danger">{t('{n} open', { n: r.secrets.open })}</Pill>
                        : <Pill tone="success">{t('None')}</Pill>}
                    </td>
                    <td className="px-3 py-2">
                      {f.daysSinceRelease === null ? '—' : <Pill tone={stale ? 'warning' : 'neutral'}>{t('{n} days ago', { n: f.daysSinceRelease })}</Pill>}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {f.updatePrs}{f.oldestUpdatePrDays !== null && <span className="text-xs text-muted-foreground"> · {t('oldest {n} days', { n: f.oldestUpdatePrDays })}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {d?.errors.map(e => <p key={e} className="text-xs text-danger">{e}</p>)}
    </div>
  );
}
