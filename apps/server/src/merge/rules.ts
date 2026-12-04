// Pure rules: can this PR be merged from the deck right now? Every reason is a stable code the screen translates.
import type { Config } from '../config.js';
import { isProductionBase } from '../agents/dispatcher.js';
import type { MergeMethod, MergeState } from './github-merge.js';

export type MergeReason =
  | 'disabled' | 'not_open' | 'draft' | 'production_base' | 'checks_not_green' | 'not_approved'
  | 'not_mergeable' | 'method_not_allowed' | 'sha_mismatch' | 'token_permission';

export interface MergeEvaluation { ready: boolean; reasons: MergeReason[]; method: MergeMethod | null }

/** Latest decisive review of each person (APPROVED / CHANGES_REQUESTED; DISMISSED clears it). */
function latestByPerson(reviews: MergeState['reviews']): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of reviews) {
    if (!r.author) continue;
    if (r.state === 'DISMISSED') m.delete(r.author);
    else if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED') m.set(r.author, r.state);
  }
  return m;
}

function approved(s: MergeState): boolean {
  if (s.reviewDecision === 'APPROVED') return true;
  if (s.reviewDecision !== null) return false;
  const latest = [...latestByPerson(s.reviews)].filter(([who]) => who !== s.author);
  return latest.some(([, st]) => st === 'APPROVED') && !latest.some(([, st]) => st === 'CHANGES_REQUESTED');
}

export function resolveMethod(s: MergeState, cfg: Pick<Config, 'merge'>): MergeMethod | null {
  const m: MergeMethod = cfg.merge.method === 'repo' ? s.defaultMethod : cfg.merge.method;
  return s.allowed[m] ? m : null;
}

export function evaluate(s: MergeState, cfg: Pick<Config, 'merge' | 'deploy'>, expectedSha?: string): MergeEvaluation {
  const reasons: MergeReason[] = [];
  if (!cfg.merge.enabled) reasons.push('disabled');
  if (s.state !== 'OPEN') reasons.push('not_open');
  if (s.isDraft) reasons.push('draft');
  if (isProductionBase(s.base, cfg.deploy.prodBranches)) reasons.push('production_base');
  if (s.rollup !== 'SUCCESS' || (s.lastCommitOid !== null && s.lastCommitOid !== s.headSha) || s.lastCommitOid === null) reasons.push('checks_not_green');
  if (!approved(s)) reasons.push('not_approved');
  const statusOk = s.mergeStateStatus === null || s.mergeStateStatus === 'CLEAN' || s.mergeStateStatus === 'HAS_HOOKS';
  if (s.mergeable !== 'MERGEABLE' || !statusOk) reasons.push('not_mergeable');
  const method = resolveMethod(s, cfg);
  if (!method) reasons.push('method_not_allowed');
  if (expectedSha !== undefined && expectedSha !== s.headSha) reasons.push('sha_mismatch');
  return { ready: reasons.length === 0, reasons, method };
}
