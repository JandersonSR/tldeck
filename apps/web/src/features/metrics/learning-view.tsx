// "Learning themes" tab of Metrics (by theme, never by person): same content as the report, with a window selector.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { LearningNote, ThemeCards } from '@/features/learning/learning-section';
import { useLearning } from '@/hooks/use-learning';
import { t } from '@/lib/i18n';

const WINDOWS = [30, 90, 180] as const;

export function LearningView() {
  const [days, setDays] = useState<number>(90);
  const q = useLearning(days);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <LearningNote />
        <div className="ml-auto flex items-center gap-1" role="group" aria-label={t('Window')}>
          {WINDOWS.map(d => (
            <Button key={d} size="xs" variant={days === d ? 'default' : 'outline'} aria-pressed={days === d} onClick={() => setDays(d)}>
              {t('{n} days', { n: d })}
            </Button>
          ))}
        </div>
      </div>
      {q.isLoading && <div className="grid gap-3 md:grid-cols-3">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-32" />)}</div>}
      {q.error && <p className="text-sm text-danger">{(q.error as Error).message}</p>}
      {q.data && <ThemeCards learning={q.data} />}
    </div>
  );
}
