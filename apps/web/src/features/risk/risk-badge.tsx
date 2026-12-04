// Risk pill of a PR: level, with the factors and the suggested review route in the tooltip.
import { Pill, type Tone } from '@/components/common';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useRisk, type RiskFactorId, type RiskLevel } from '@/hooks/use-risk';
import { k, t } from '@/lib/i18n';

const TONE: Record<RiskLevel, Tone> = { low: 'success', medium: 'warning', high: 'danger' };
const LABEL: Record<RiskLevel, string> = { low: k('Low risk'), medium: k('Medium risk'), high: k('High risk') };
const FACTOR: Record<RiskFactorId, string> = {
  size: k('Size {size} ({lines} lines)'),
  files: k('{count} files changed'),
  hot_files: k('{count} files changed often lately'),
  incident_files: k('{count} files were in a change that caused an incident'),
  prod_base: k('Targets {base}'),
  critical_path: k('{count} files in critical paths'),
  feats: k('Touches {count} features'),
  new_author: k('Author has {merged} merged PRs here'),
};

export function RiskBadge({ url }: { url: string }) {
  const { byUrl } = useRisk();
  const risk = byUrl.get(url);
  if (!risk) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span><Pill tone={TONE[risk.level]}>{t(LABEL[risk.level])} · {risk.score}</Pill></span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <p className="font-medium">{risk.route === 'owner' ? t('Needs the owner') : t('Peer review + AI pre-review')}</p>
        {risk.factors.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {risk.factors.map(f => <li key={f.id}>+{f.points} {t(FACTOR[f.id], f.detail)}</li>)}
          </ul>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
