// Text of each attention kind (translation keys; the screen calls t(key, item.vars)).
import { k, t } from '@/lib/i18n';
import { STATUS_META, type DeployStatus } from '@/lib/board-types';
import type { AttentionKind } from '@/hooks/use-attention';

export const ATTENTION_TEXT: Record<AttentionKind, string> = {
  wip_exceeded: k('{person} has {open} open PRs, above the WIP limit'),
  pr_stale: k('{title} has waited {hours} h in {status} (usual limit: {limit} h)'),
  merge_ready: k('{title} is ready to merge'),
  ci_failing: k('CI {workflow} in {repo} fails {rate}% of runs'),
  ci_flaky: k('CI {workflow} in {repo} needed {runs} reruns to pass'),
  slo_burn: k('SLO {name} is burning its error budget {rate}x faster than planned'),
  slo_exhausted: k('SLO {name} used up its error budget ({consumed}%)'),
  risk_owner_review: k('{title} is high risk and needs the owner'),
};

// Vars that carry a code (e.g. a deploy status) are translated before interpolation.
export function attentionVars(vars: Record<string, string | number>): Record<string, string | number> {
  const s = vars.status;
  if (typeof s === 'string' && s in STATUS_META) return { ...vars, status: t(STATUS_META[s as DeployStatus].label).toLowerCase() };
  return vars;
}
