// "SLOs" tab of Metrics: error budget used, burn rate and freeze signal per SLO (process metric, never per person).
import { Gauge, Info, Snowflake } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, Pill, type Tone } from '@/components/common';
import { useSlo, type SloItem } from '@/hooks/use-slo';
import { locale, serverText, t } from '@/lib/i18n';
import { ServiceChips } from '@/features/catalog/service-chips';
import { Tile } from './shared';

const num = (x: number) => x.toLocaleString(locale(), { maximumFractionDigits: 1 });
const pctOf = (x: number | null) => (x === null ? '—' : `${num(x * 100)}%`);

function toneOf(i: SloItem): Tone {
  if (i.consumed === null) return 'neutral';
  if (i.consumed >= 1) return 'danger';
  if ((i.burnRate ?? 0) > 1 || i.freeze) return 'warning';
  return 'success';
}

const BAR: Record<Tone, string> = { danger: 'bg-danger', warning: 'bg-warning', success: 'bg-success', info: 'bg-series-1', neutral: 'bg-muted-foreground' };

function SloRow({ i }: { i: SloItem }) {
  const tone = toneOf(i);
  const width = i.consumed === null ? 0 : Math.min(100, i.consumed * 100);
  const sourceLabel = i.source === 'prometheus' ? t('Prometheus query') : i.source === 'incidents' ? t('Incident log') : t('Infrastructure events');
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{i.name}</span>
        <ServiceChips services={i.service ? [i.service] : []} />
        <span className="text-xs text-muted-foreground tabular-nums">{t('{objective}% in {days} days', { objective: num(i.objective), days: i.windowDays })}</span>
        <span className="text-[11px] text-muted-foreground">· {sourceLabel}</span>
        <div className="ml-auto flex items-center gap-1.5">
          {i.freeze && <Pill tone="danger"><Snowflake className="mr-1 size-3" />{t('Consider a release freeze')}</Pill>}
          {i.consumed === null ? <Pill>{t('Not measured')}</Pill> : <Pill tone={tone}>{t('{n}% of the budget used', { n: num(i.consumed * 100) })}</Pill>}
        </div>
      </div>
      <div className="h-2 overflow-hidden rounded-sm bg-muted" role="img" aria-label={t('{n}% of the budget used', { n: num((i.consumed ?? 0) * 100) })}>
        <div className={`h-full ${BAR[tone]}`} style={{ width: `${width}%` }} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{t('Burn rate (24 h)')}: <span className="tabular-nums text-foreground">{i.burnRate === null ? '—' : `${num(i.burnRate)}x`}</span></span>
        {i.badRatio !== null && <span>{t('Bad time or requests')}: <span className="tabular-nums text-foreground">{pctOf(i.badRatio)}</span></span>}
      </div>
      {i.error && <p className="text-xs text-danger">{serverText(i.error)}</p>}
      {i.incidents.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('Linked incidents')}: {i.incidents.map(x => `${x.title} (${x.severity})`).join(' · ')}
        </p>
      )}
    </li>
  );
}

export function SloView() {
  const q = useSlo();
  const d = q.data;
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Info className="size-3.5" /> {t('Error budget = 100% minus the objective. A burn rate above 1x spends it faster than the window allows. Measures the service, never people.')}
      </p>

      {q.isLoading && <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {d && !d.configured && (
        <div className="rounded-xl border border-dashed">
          <EmptyState icon={Gauge} title={t('SLOs not configured')}
            description={d.error ? serverText(d.error) : t('Point SLO_FILE to a definitions file (see docs/slo.example.json) to follow the error budget.')} />
        </div>
      )}
      {d?.configured && d.items.length === 0 && (
        <div className="rounded-xl border border-dashed"><EmptyState icon={Gauge} title={t('No SLOs defined')} description={t('The definitions file has no SLOs yet.')} /></div>
      )}
      {d?.configured && d.items.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label={t('SLOs')} value={String(d.items.length)} />
            <Tile label={t('Burning budget')} value={String(d.items.filter(i => (i.burnRate ?? 0) > 1).length)} sub={t('burn rate above 1x')} />
            <Tile label={t('Budget used up')} value={String(d.items.filter(i => (i.consumed ?? 0) >= 1).length)} />
            <Tile label={t('Freeze signal')} value={String(d.items.filter(i => i.freeze).length)} sub={t('at {n}% of the budget', { n: d.freezeAt })} />
          </div>
          <section className="overflow-hidden rounded-xl border bg-card shadow-xs">
            <ul className="divide-y">{d.items.map(i => <SloRow key={i.id} i={i} />)}</ul>
          </section>
        </>
      )}
    </div>
  );
}
