// "Costs" tab of Metrics: AI cost from the deck (runs + office) and read-only cloud billing. By source, never per person.
import { Info, RefreshCw, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, Pill, type Tone } from '@/components/common';
import { useFinops, useRefreshFinops, type CostLine, type FinOpsView } from '@/hooks/use-finops';
import { locale, serverText, t } from '@/lib/i18n';

const BAR: Record<Tone, string> = { danger: 'bg-danger', warning: 'bg-warning', success: 'bg-success', info: 'bg-series-1', neutral: 'bg-muted-foreground' };

const money = (n: number | null, currency: string) => {
  if (n === null) return '—';
  try { return new Intl.NumberFormat(locale(), { style: 'currency', currency, maximumFractionDigits: 2 }).format(n); } catch { return `${n.toFixed(2)} ${currency}`; }
};
const SOURCES: Record<string, string> = { digitalocean: 'DigitalOcean', azure: 'Azure' };

function budgetTone(pct: number | null): Tone { return pct === null ? 'neutral' : pct >= 100 ? 'danger' : pct >= 80 ? 'warning' : 'success'; }

function BudgetCard({ title, amount, projected, budget, pct, currency, children }: {
  title: string; amount: number | null; projected: number | null; budget: number | null; pct: number | null; currency: string; children?: React.ReactNode;
}) {
  const tone = budgetTone(pct);
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {pct !== null && <Pill tone={tone} className="ml-auto">{t('{n}% of the budget', { n: Math.round(pct) })}</Pill>}
      </div>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">{money(amount, currency)}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{t('Projected')}: <span className="tabular-nums text-foreground">{money(projected, currency)}</span></span>
        <span>{t('Budget')}: <span className="tabular-nums text-foreground">{budget === null ? t('Not set') : money(budget, currency)}</span></span>
      </div>
      {pct !== null && (
        <div className="h-2 overflow-hidden rounded-sm bg-muted" role="img" aria-label={t('{n}% of the budget', { n: Math.round(pct) })}>
          <div className={`h-full ${BAR[tone]}`} style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      )}
      {children}
    </section>
  );
}

function Trend({ d }: { d: FinOpsView }) {
  const max = Math.max(0.0001, ...d.trend.map(x => Math.max(x.aiUsd, x.cloud ?? 0)));
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-xs">
      <h3 className="text-sm font-medium">{t('Last 6 months')}</h3>
      <div className="grid grid-cols-6 gap-2">
        {d.trend.map(m => (
          <div key={m.month} className="space-y-1 text-center">
            <div className="flex h-24 items-end justify-center gap-1">
              <div className="w-3 rounded-t-sm bg-series-1" style={{ height: `${(m.aiUsd / max) * 100}%` }} title={`${t('AI')}: ${money(m.aiUsd, 'USD')}`} />
              <div className="w-3 rounded-t-sm bg-series-2" style={{ height: `${((m.cloud ?? 0) / max) * 100}%` }} title={`${t('Cloud')}: ${money(m.cloud, d.cloud.currency)}`} />
            </div>
            <p className="text-[11px] text-muted-foreground tabular-nums">{m.month}</p>
          </div>
        ))}
      </div>
      <p className="flex gap-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-series-1" />{t('AI')}</span>
        <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-series-2" />{t('Cloud')}</span>
      </p>
    </section>
  );
}

function LineRow({ l }: { l: CostLine }) {
  const state = l.state === 'ok'
    ? <Pill tone={l.kind === 'manual' ? 'info' : 'success'}>{l.kind === 'manual' ? t('Manual') : t('OK')}</Pill>
    : <Pill tone={l.state === 'error' ? 'danger' : 'warning'} title={l.hint ? serverText(l.hint) : undefined}>{t('Not available')}</Pill>;
  return (
    <tr className="border-b last:border-0">
      <td className="px-3 py-2 font-medium">{SOURCES[l.source] ?? l.source}</td>
      <td className="px-3 py-2 tabular-nums">{money(l.amount, l.currency)}</td>
      <td className="px-3 py-2">{state}{l.hint && l.state !== 'ok' && <span className="ml-2 text-xs text-muted-foreground">{serverText(l.hint)}</span>}</td>
    </tr>
  );
}

export function CostView() {
  const q = useFinops();
  const refresh = useRefreshFinops();
  const d = q.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Info className="size-3.5" /> {t('AI cost comes from deck runs and the office. Cloud billing is read-only and opt-in. Costs are by source, never per person.')}
        </p>
        <Button size="xs" variant="outline" className="lg:ml-auto" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
          <RefreshCw className={refresh.isPending ? 'animate-spin' : ''} /> {t('Refresh')}
        </Button>
      </div>

      {q.isLoading && <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-32" />)}</div>}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {d && (
        <>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <BudgetCard title={t('AI')} amount={d.ai.usd} projected={d.ai.projectedUsd} budget={d.ai.budgetUsd} pct={d.ai.pct} currency="USD">
              <p className="text-xs text-muted-foreground">
                {t('Reviews')} {money(d.ai.byKind.review, 'USD')} · {t('Tasks')} {money(d.ai.byKind.task, 'USD')} · {t('Evals')} {money(d.ai.byKind.eval, 'USD')} · {t('Office')} {money(d.ai.byKind.office, 'USD')}
              </p>
            </BudgetCard>
            <BudgetCard title={t('Cloud')} amount={d.cloud.amount} projected={d.cloud.projected} budget={d.cloud.budget} pct={d.cloud.pct} currency={d.cloud.currency}>
              {!d.cloudBilling && <p className="text-xs text-muted-foreground">{t('Cloud billing is off. Set FINOPS_CLOUD_BILLING=on to read it; manual costs still count.')}</p>}
            </BudgetCard>
          </div>
          <Trend d={d} />
          {d.cloud.lines.length === 0 ? (
            <div className="rounded-xl border border-dashed"><EmptyState icon={Wallet} title={t('No cloud cost lines')} description={t('Turn on FINOPS_CLOUD_BILLING or add FINOPS_MANUAL_COSTS (for example heroku=12.5).')} /></div>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{t('Source')}</th>
                    <th className="px-3 py-2 font-medium">{t('Month to date')}</th>
                    <th className="px-3 py-2 font-medium">{t('State')}</th>
                  </tr>
                </thead>
                <tbody>{d.cloud.lines.map(l => <LineRow key={`${l.source}:${l.kind}`} l={l} />)}</tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">{t('Costs in other currencies are listed but not summed.')}</p>
        </>
      )}
    </div>
  );
}
