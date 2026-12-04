// Learning themes (by theme, never by person): cards with evidence per source, trend and suggested topics.
// Used by the weekly report and by the "Learning themes" tab of Metrics.
import { GraduationCap, Info, TrendingDown, TrendingUp } from 'lucide-react';
import { Pill, type Tone } from '@/components/common';
import type { LearningSummary, LearningTheme } from '@/hooks/use-report';
import { k, serverText, t } from '@/lib/i18n';

const THEME_LABEL: Record<string, string> = {
  security: k('Security'), tests: k('Tests'), 'error-handling': k('Error handling'), validation: k('Validation'),
  performance: k('Performance'), observability: k('Observability'), 'deploy-release': k('Deploy and release'),
  'config-infra': k('Configuration and infrastructure'), 'data-migrations': k('Data migrations'),
  dependencies: k('Dependencies'), naming: k('Naming'), other: k('Other'),
};

const TREND: Record<LearningTheme['trend'], { label: string; tone: Tone }> = {
  up: { label: k('Rising'), tone: 'warning' },
  down: { label: k('Falling'), tone: 'success' },
  same: { label: k('Stable'), tone: 'neutral' },
  new: { label: k('New'), tone: 'info' },
};

export function LearningNote() {
  return (
    <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <Info className="size-3.5 shrink-0" /> {t('Grouped by theme from accepted review findings, incidents and postmortem lessons. Never by person.')}
    </p>
  );
}

export function ThemeCards({ learning }: { learning: LearningSummary }) {
  if (learning.themes.length === 0) {
    return <p className="text-xs text-muted-foreground">{t('Not enough evidence for a learning theme in this window.')}</p>;
  }
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {learning.themes.map(th => {
        const trend = TREND[th.trend];
        return (
          <div key={th.theme} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{t(THEME_LABEL[th.theme] ?? th.theme)}</span>
              <Pill tone={trend.tone} className="ml-auto">
                {th.trend === 'up' && <TrendingUp className="mr-1 size-3" />}
                {th.trend === 'down' && <TrendingDown className="mr-1 size-3" />}
                {t(trend.label)}
              </Pill>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t('{findings} findings · {incidents} incidents · {lessons} lessons', { findings: th.evidence.findings, incidents: th.evidence.incidents, lessons: th.evidence.lessons })}
            </p>
            {th.topics.length > 0 && (
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('Suggested topics')}</p>
                <ul className="list-disc space-y-0.5 pl-4 text-xs">{th.topics.map(x => <li key={x}>{serverText(x)}</li>)}</ul>
              </div>
            )}
            {th.examples.length > 0 && (
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('Examples')}</p>
                <ul className="space-y-0.5 text-xs text-muted-foreground">{th.examples.map(x => <li key={x} className="truncate" title={x}>{x}</li>)}</ul>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Section of the weekly report. Renders nothing when there is no summary. */
export function LearningSection({ learning }: { learning?: LearningSummary | undefined }) {
  if (!learning) return null;
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <GraduationCap className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">{t('Learning themes')}</h3>
        <span className="ml-auto text-xs text-muted-foreground">{t('last {n} days', { n: learning.windowDays })}</span>
      </div>
      <div className="space-y-3 p-4 text-sm">
        <ThemeCards learning={learning} />
        <LearningNote />
      </div>
    </section>
  );
}
