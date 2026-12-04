// Services table of the catalog. Owners are teams/roles; there is no per-team evaluation here.
import { useMemo, useState } from 'react';
import { BookOpen, Library } from 'lucide-react';
import { EmptyState, Pill } from '@/components/common';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCatalog, type CatalogService } from '@/hooks/use-catalog';
import { serverText, t } from '@/lib/i18n';

const hay = (s: CatalogService) => [s.id, s.name, s.owner.team, s.owner.role ?? '', ...s.aliases, ...s.repos].join(' ').toLowerCase();

export function ServicesPanel() {
  const q = useCatalog();
  const [text, setText] = useState('');
  const d = q.data;
  const services = d?.services ?? [];
  const dependents = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of services) for (const dep of s.dependsOn) m.set(dep, [...(m.get(dep) ?? []), s.id]);
    return m;
  }, [services]);
  const needle = text.trim().toLowerCase();
  const rows = needle ? services.filter(s => hay(s).includes(needle)) : services;

  return (
    <div className="space-y-4">
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {d && !d.summary.configured && (
        <div className="rounded-xl border border-dashed">
          <EmptyState icon={Library} title={t('Service catalog not configured')}
            description={t('Point CATALOG_FILE to a catalog file (see docs/catalog.example.json) to list services, owners and runbooks.')} />
        </div>
      )}
      {d?.summary.configured && d.summary.error && <p className="text-sm text-danger">{t('The service catalog file is invalid: {error}', { error: serverText(d.summary.error) })}</p>}
      {d?.summary.warnings.map(w => <p key={w} className="text-xs text-warning">{w}</p>)}
      {d?.summary.configured && !d.summary.error && services.length === 0 && (
        <div className="rounded-xl border border-dashed"><EmptyState icon={Library} title={t('No services defined')} description={t('The catalog file has no services yet.')} /></div>
      )}
      {services.length > 0 && (
        <>
          <Input value={text} onChange={e => setText(e.target.value)} placeholder={t('Search service, team or repository')} aria-label={t('Search')} className="max-w-sm" />
          <section className="overflow-x-auto rounded-xl border bg-card shadow-xs">
            <table className="w-full text-sm">
              <thead className="border-b text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('Service')}</th>
                  <th className="px-3 py-2 font-medium">{t('Tier')}</th>
                  <th className="px-3 py-2 font-medium">{t('Team / role')}</th>
                  <th className="px-3 py-2 font-medium">{t('Repositories')}</th>
                  <th className="px-3 py-2 font-medium">{t('Runbook')}</th>
                  <th className="px-3 py-2 font-medium">{t('Depends on')}</th>
                  <th className="px-3 py-2 font-medium">{t('Dependents')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map(s => (
                  <tr key={s.id} className="align-top">
                    <td className="px-3 py-2"><div className="font-medium">{s.name}</div><div className="font-mono text-[11px] text-muted-foreground">{s.id}</div></td>
                    <td className="px-3 py-2"><Pill tone={s.tier === 1 ? 'danger' : s.tier === 2 ? 'warning' : 'neutral'}>T{s.tier}</Pill></td>
                    <td className="px-3 py-2">{s.owner.team}{s.owner.role && <span className="text-muted-foreground"> · {s.owner.role}</span>}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col gap-0.5">
                        {s.repos.map(r => <a key={r} href={`https://github.com/${r}`} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-primary hover:underline">{r}</a>)}
                        {s.repos.length === 0 && <span className="text-muted-foreground">—</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {s.runbook
                        ? <a href={s.runbook} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline"><BookOpen className="size-3.5" />{t('Runbook')}</a>
                        : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-3 py-2 text-xs">{s.dependsOn.length ? s.dependsOn.join(', ') : '—'}</td>
                    <td className="px-3 py-2 text-xs">{dependents.get(s.id)?.join(', ') ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="px-4 py-6 text-center text-xs text-muted-foreground">{t('No services match the search.')}</p>}
          </section>
        </>
      )}
    </div>
  );
}
