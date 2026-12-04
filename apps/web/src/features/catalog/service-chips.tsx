// Chips for service names: tier and runbook from the catalog; an unknown name is a plain chip.
import { BookOpen } from 'lucide-react';
import { Pill } from '@/components/common';
import { useCatalogLookup } from '@/hooks/use-catalog';
import { t } from '@/lib/i18n';

export function ServiceChips({ services }: { services: string[] }) {
  const names = [...new Set(services.map(s => s.trim()).filter(Boolean))].slice(0, 20);
  const q = useCatalogLookup(names);
  if (!names.length) return null;
  const byName = new Map((q.data?.items ?? []).map(i => [i.name, i.service]));
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {names.map(name => {
        const s = byName.get(name);
        if (!s) return <Pill key={name}>{name}</Pill>;
        const who = s.owner.role ? `${s.owner.team} · ${s.owner.role}` : s.owner.team;
        return (
          <Pill key={name} tone={s.tier === 1 ? 'danger' : 'info'} title={`${s.name} — ${who}`}>
            {name}
            <span className="tabular-nums opacity-70">T{s.tier}</span>
            {s.runbook && (
              <a href={s.runbook} target="_blank" rel="noreferrer" aria-label={t('Runbook')} title={t('Runbook')} className="inline-flex" onClick={e => e.stopPropagation()}>
                <BookOpen className="size-3" />
              </a>
            )}
          </Pill>
        );
      })}
    </span>
  );
}
