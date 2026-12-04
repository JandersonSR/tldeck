// "Flow health" tab of Metrics: WIP above the limit and PRs waiting longer than usual. Process signals, never a ranking of people.
import { Gauge, Info } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, Pill } from '@/components/common';
import { useFlow, type FlowHealth } from '@/hooks/use-flow';
import { STATUS_META, type DeployStatus } from '@/lib/board-types';
import { k, t } from '@/lib/i18n';
import { Tile } from './shared';

const THRESHOLD_STATUS = ['review_queue', 're_review', 'waiting_approves'] as const;

function Thresholds({ d }: { d: FlowHealth }) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <h3 className="border-b px-4 py-3 text-sm font-semibold">{t('Usual waiting time')}</h3>
      <table className="w-full text-xs">
        <thead className="text-muted-foreground"><tr className="border-b text-left">
          <th className="px-4 py-2 font-medium">{t('Status')}</th>
          <th className="px-4 text-right font-medium">{t('Limit')}</th>
          <th className="px-4 text-right font-medium">{t('Samples')}</th>
          <th className="px-4 font-medium">{t('Source')}</th>
        </tr></thead>
        <tbody>
          {THRESHOLD_STATUS.map(s => {
            const th = d.thresholds[s];
            return (
              <tr key={s} className="border-b last:border-0">
                <td className="px-4 py-2">{t(STATUS_META[s as DeployStatus].label)}</td>
                <td className="px-4 text-right tabular-nums">{th.hours} h</td>
                <td className="px-4 text-right tabular-nums">{th.samples}</td>
                <td className="px-4 text-muted-foreground">{th.fallback ? t('fixed default (few samples)') : t('percentile of the last 90 days')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function FlowHealthView() {
  const q = useFlow();
  const d = q.data;
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Info className="size-3.5" /> {t('Signals about the process, not about people: the list shows only who is above the limit, in alphabetical order.')}
      </p>
      {q.isLoading && <Skeleton className="h-64" />}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label={t('WIP limit per person')} value={d.wipLimit === null ? t('off') : String(d.wipLimit)} sub={d.wipLimit === null ? t('Set WIP_LIMIT_PER_PERSON to turn it on') : undefined} />
            <Tile label={t('People above the limit')} value={String(d.overLimit.length)} />
            <Tile label={t('PRs waiting longer than usual')} value={String(d.stale.length)} />
          </div>

          {d.wipLimit !== null && d.overLimit.length > 0 && (
            <section className="rounded-xl border bg-card p-4 shadow-xs">
              <h3 className="mb-2 text-sm font-semibold">{t('Above the WIP limit')}</h3>
              <ul className="space-y-1 text-xs">
                {d.overLimit.map(o => <li key={o.person}><b>{o.person}</b> <span className="text-muted-foreground">{t('{open} open PRs', { open: o.open })}</span></li>)}
              </ul>
              <p className="mt-2 text-[11px] text-muted-foreground">{t('Suggestion: finish or hand over open PRs before starting new ones.')}</p>
            </section>
          )}

          <section className="overflow-hidden rounded-xl border bg-card shadow-xs">
            <h3 className="border-b px-4 py-3 text-sm font-semibold">{t('PRs waiting longer than usual')}</h3>
            {d.stale.length === 0 ? (
              <EmptyState icon={Gauge} title={t('No PR is waiting longer than usual')} />
            ) : (
              <table className="w-full text-xs">
                <thead className="text-muted-foreground"><tr className="border-b text-left">
                  <th className="px-4 py-2 font-medium">PR</th><th className="px-4 font-medium">{t('Status')}</th>
                  <th className="px-4 text-right font-medium">{t('Waiting')}</th><th className="px-4 text-right font-medium">{t('Limit')}</th>
                </tr></thead>
                <tbody>
                  {d.stale.map(p => (
                    <tr key={p.url} className="border-b last:border-0">
                      <td className="px-4 py-2"><a href={p.url} target="_blank" rel="noreferrer" className="hover:underline">{p.title}</a></td>
                      <td className="px-4"><Pill tone={STATUS_META[p.status as DeployStatus]?.tone ?? 'neutral'}>{t(STATUS_META[p.status as DeployStatus]?.label ?? k(p.status))}</Pill></td>
                      <td className="px-4 text-right tabular-nums text-warning">{p.waitingHours} h</td>
                      <td className="px-4 text-right tabular-nums">{p.thresholdHours} h</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <Thresholds d={d} />
        </>
      )}
    </div>
  );
}
