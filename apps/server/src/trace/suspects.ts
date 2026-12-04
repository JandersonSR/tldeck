// Suspect PRs of an incident: merged shortly before it started. Pure (no I/O): the service feeds it.
import { parsePrUrl } from '../agents/context.js';
import { isProductionBase } from '../agents/dispatcher.js';

export interface SuspectPrInput {
  url: string; title: string; repo?: string | undefined; base?: string | undefined;
  mergedAt?: Date | string | null | undefined; state?: string | undefined;
}
export interface SuspectIncident { startedAt: Date | string; services?: string[] | undefined }
export interface SuspectOpts {
  hours: number;
  serviceRepos: Array<{ service: string; repos: string[] }>;
  prodBranches?: string[];
  /** Risk score per PR url (deck_pr_risk); absent = unknown. */
  risk?: Map<string, number>;
  limit?: number;
  /** deck_pr_risk score from which a PR counts as high risk (RISK_HIGH_SCORE). */
  highScore?: number;
}
export type SuspectReason = 'production_base' | 'high_risk' | 'closest' | 'window';
export interface SuspectPr {
  url: string; title: string; repo: string; base?: string; mergedAt: string;
  hoursBefore: number; score: number | null; reason: SuspectReason; serviceMatch: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();

export function prRepo(pr: Pick<SuspectPrInput, 'url' | 'repo'>): string {
  const p = parsePrUrl(pr.url);
  return p ? `${p.owner}/${p.repo}` : pr.repo ?? '';
}

/** Repos mapped to the incident's services (empty when TRACE_SERVICE_REPOS maps none of them). */
export function reposForServices(services: string[] | undefined, map: SuspectOpts['serviceRepos']): Set<string> {
  const wanted = new Set((services ?? []).map(norm));
  const out = new Set<string>();
  for (const m of map) if (wanted.has(norm(m.service))) for (const r of m.repos) out.add(norm(r));
  return out;
}

export function suspectPrs(incident: SuspectIncident, prs: SuspectPrInput[], opts: SuspectOpts): SuspectPr[] {
  const end = new Date(incident.startedAt).getTime();
  if (!Number.isFinite(end)) return [];
  const start = end - opts.hours * 3_600_000;
  const repos = reposForServices(incident.services, opts.serviceRepos);
  const scoped = repos.size > 0;
  const seen = new Set<string>();
  const rows = prs.flatMap(pr => {
    if (!pr.mergedAt || seen.has(pr.url)) return [];
    const at = new Date(pr.mergedAt).getTime();
    if (!Number.isFinite(at) || at < start || at > end) return [];
    const repo = prRepo(pr);
    if (scoped && !repos.has(norm(repo))) return [];
    seen.add(pr.url);
    const prod = !!pr.base && isProductionBase(pr.base, opts.prodBranches ?? []);
    return [{ pr, repo, at, prod, score: opts.risk?.get(pr.url) ?? null }];
  });
  rows.sort((a, b) => Number(b.prod) - Number(a.prod) || b.at - a.at || (b.score ?? -1) - (a.score ?? -1) || a.pr.url.localeCompare(b.pr.url));
  const topProximity = rows.length ? Math.max(...rows.map(r => r.at)) : 0;
  return rows.slice(0, opts.limit ?? 5).map(({ pr, repo, at, prod, score }): SuspectPr => ({
    url: pr.url, title: pr.title, repo, ...(pr.base ? { base: pr.base } : {}),
    mergedAt: new Date(at).toISOString(),
    hoursBefore: Math.round(((end - at) / 3_600_000) * 10) / 10,
    score,
    reason: prod ? 'production_base' : (score ?? 0) >= (opts.highScore ?? 6) ? 'high_risk' : at === topProximity ? 'closest' : 'window',
    serviceMatch: scoped,
  }));
}
