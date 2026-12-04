// Pure risk score of a PR: sums factors, then maps the total to a level and a review route.
import { prSize } from '../domain/reviews.js';
import { isProductionBase } from '../agents/dispatcher.js';
import { globMatch } from '../featmap/search.js';
import type { RiskFactor, RiskLevel, RiskRoute } from '../insights/contracts.js';

export interface RiskRules {
  criticalPaths: string[]; highScore: number; mediumScore: number; hotMinPrs: number; newAuthorPrs: number;
  prodBranches?: string[];
  /** True when at least one feat-map is configured (the FEAT factor needs somewhere to look them up). */
  featMapsConfigured?: boolean;
}

export interface RiskInput {
  additions: number; deletions: number; changedFiles: number;
  files: string[];
  base: string;
  /** Title, body and head branch, joined (only used to find FEAT-* ids). */
  text: string;
  /** Files of this PR that changed in at least `hotMinPrs` distinct PRs of the same repo in 90 days. */
  hotFiles: string[];
  /** Files of this PR that were also in a PR cited as the cause of an incident. */
  incidentFiles: string[];
  /** Merged PRs of the author in the repo in 180 days; undefined when the author is unknown. */
  authorMergedPrs?: number | undefined;
}

export interface RiskResult { score: number; level: RiskLevel; route: RiskRoute; factors: RiskFactor[] }

const SIZE_POINTS = { XS: 0, S: 1, M: 2, L: 3, XL: 4 } as const;

export function scoreRisk(input: RiskInput, rules: RiskRules): RiskResult {
  const factors: RiskFactor[] = [];
  const add = (id: RiskFactor['id'], points: number, detail: RiskFactor['detail']) => {
    if (points > 0) factors.push({ id, points, detail });
  };

  const size = prSize(input.additions, input.deletions);
  add('size', SIZE_POINTS[size], { size, lines: input.additions + input.deletions });

  const n = input.changedFiles;
  add('files', n > 20 ? 2 : n > 10 ? 1 : 0, { count: n });

  if (input.hotFiles.length) add('hot_files', 2, { count: input.hotFiles.length, minPrs: rules.hotMinPrs, example: input.hotFiles[0]! });
  if (input.incidentFiles.length) add('incident_files', 3, { count: input.incidentFiles.length, example: input.incidentFiles[0]! });
  if (isProductionBase(input.base, rules.prodBranches ?? [])) add('prod_base', 3, { base: input.base });

  const critical = rules.criticalPaths.length
    ? input.files.filter(f => rules.criticalPaths.some(p => globMatch(p, f)))
    : [];
  if (critical.length) add('critical_path', 3, { count: critical.length, example: critical[0]! });

  const feats = new Set((input.text.match(/FEAT-[\w-]+/g) ?? []).map(s => s.toUpperCase()));
  if (feats.size >= 2 && rules.featMapsConfigured) add('feats', 1, { count: feats.size });

  if (input.authorMergedPrs !== undefined && input.authorMergedPrs < rules.newAuthorPrs) {
    add('new_author', 2, { merged: input.authorMergedPrs, below: rules.newAuthorPrs });
  }

  const score = factors.reduce((s, f) => s + f.points, 0);
  const level: RiskLevel = score >= rules.highScore ? 'high' : score >= rules.mediumScore ? 'medium' : 'low';
  return { score, level, route: level === 'high' ? 'owner' : 'peer_ai', factors };
}
