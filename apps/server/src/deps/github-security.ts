// Dependabot, secret scanning and release freshness of a repo. Read-only GitHub calls.
// Secret VALUES are never read: hide_secret=true on the request and a schema that keeps only {number, created_at}.
import { z } from 'zod';
import type { AvailState, DepsRepoHealth, Mask } from '../insights/contracts.js';
import { ghStatusOf, type GitHubClient } from '../sources/github.js';

type Gh = Pick<GitHubClient, 'rest' | 'graphql'>;
type Dependabot = DepsRepoHealth['dependabot'];
type Secrets = DepsRepoHealth['secrets'];
type Freshness = DepsRepoHealth['freshness'];

export const PAGE = 100;
const DAY = 86_400_000;

const DependabotPage = z.array(z.object({
  number: z.number(),
  security_advisory: z.object({ severity: z.string() }),
  dependency: z.object({ package: z.object({ name: z.string(), ecosystem: z.string() }).partial() }).partial(),
}));
// Only these two fields survive the parse: z.object strips everything else (including any secret value).
const SecretPage = z.array(z.object({ number: z.number(), created_at: z.string() }));

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
const RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };

export function unavailableFrom(e: unknown, mask: Mask): { state: AvailState; reason: string } {
  const s = ghStatusOf(e);
  if (s === 403) return { state: 'unavailable', reason: 'no_permission_or_disabled' };
  if (s === 404) return { state: 'unavailable', reason: 'disabled_or_not_found' };
  return { state: 'error', reason: mask((e as Error)?.message ?? 'error').text };
}

export async function fetchDependabot(gh: Pick<GitHubClient, 'rest'>, owner: string, repo: string, mask: Mask): Promise<Dependabot> {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  try {
    const page = await gh.rest('GET', `/repos/${owner}/${repo}/dependabot/alerts?state=open&per_page=${PAGE}`, DependabotPage);
    for (const a of page) {
      const sev = a.security_advisory.severity.toLowerCase();
      if ((SEVERITIES as readonly string[]).includes(sev)) counts[sev as (typeof SEVERITIES)[number]]++;
    }
    const topPackages = page
      .map(a => ({ name: a.dependency.package?.name ?? '?', ecosystem: a.dependency.package?.ecosystem ?? '?', severity: a.security_advisory.severity.toLowerCase() }))
      .sort((a, b) => (RANK[b.severity] ?? 0) - (RANK[a.severity] ?? 0) || a.name.localeCompare(b.name))
      .slice(0, 5);
    return { state: 'ok', counts, truncated: page.length === PAGE, topPackages };
  } catch (e) {
    return { ...unavailableFrom(e, mask), counts, truncated: false, topPackages: [] };
  }
}

export async function fetchSecretAlerts(gh: Pick<GitHubClient, 'rest'>, owner: string, repo: string, mask: Mask, now = Date.now()): Promise<Secrets> {
  try {
    const page = await gh.rest('GET', `/repos/${owner}/${repo}/secret-scanning/alerts?state=open&per_page=${PAGE}&hide_secret=true`, SecretPage);
    const times = page.map(a => Date.parse(a.created_at)).filter(n => Number.isFinite(n));
    const oldestDays = times.length ? Math.max(0, Math.floor((now - Math.min(...times)) / DAY)) : null;
    return { state: 'ok', open: page.length, truncated: page.length === PAGE, oldestDays };
  } catch (e) {
    return { ...unavailableFrom(e, mask), open: 0, truncated: false, oldestDays: null };
  }
}

const SearchNode = z.object({ issueCount: z.number(), nodes: z.array(z.object({ createdAt: z.string().optional() })) });
const RepoNode = z.object({ pushedAt: z.string().nullable(), latestRelease: z.object({ publishedAt: z.string().nullable() }).nullable() });
const BATCH = 10;
const emptyFreshness = (): Freshness => ({ lastReleaseAt: null, daysSinceRelease: null, pushedAt: null, updatePrs: 0, oldestUpdatePrDays: null });
const ageDays = (iso: string | null | undefined, now: number): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : null;
};

/** Freshness = last release age + open Dependabot/Renovate PRs. Lockfiles are NOT analysed. */
export async function fetchFreshness(gh: Pick<GitHubClient, 'graphql'>, repos: string[], now = Date.now()): Promise<{ byRepo: Map<string, Freshness>; errors: Map<string, string> }> {
  const byRepo = new Map<string, Freshness>();
  const errors = new Map<string, string>();
  for (let i = 0; i < repos.length; i += BATCH) {
    const chunk = repos.slice(i, i + BATCH);
    const q = (alias: string, r: string, author: string) =>
      `${alias}: search(query:${JSON.stringify(`repo:${r} is:pr is:open author:app/${author} sort:created-asc`)}, type:ISSUE, first:1){ issueCount nodes{ ... on PullRequest{ createdAt } } }`;
    const body = chunk.map((r, n) => {
      const [o, name] = r.split('/');
      return `r${n}: repository(owner:${JSON.stringify(o)}, name:${JSON.stringify(name)}){ pushedAt latestRelease{ publishedAt } }\n${q(`d${n}`, r, 'dependabot')}\n${q(`n${n}`, r, 'renovate')}`;
    }).join('\n');
    try {
      const data = await gh.graphql(`query{ ${body} }`, {}, z.record(z.string(), z.unknown()));
      chunk.forEach((r, n) => {
        const repo = RepoNode.safeParse(data[`r${n}`]);
        const dep = SearchNode.safeParse(data[`d${n}`]);
        const ren = SearchNode.safeParse(data[`n${n}`]);
        const f = emptyFreshness();
        if (repo.success) {
          f.pushedAt = repo.data.pushedAt;
          f.lastReleaseAt = repo.data.latestRelease?.publishedAt ?? null;
          f.daysSinceRelease = ageDays(f.lastReleaseAt, now);
        }
        const oldest: Array<number | null> = [];
        for (const s of [dep, ren]) {
          if (!s.success) continue;
          f.updatePrs += s.data.issueCount;
          oldest.push(ageDays(s.data.nodes[0]?.createdAt, now));
        }
        const known = oldest.filter((x): x is number => x !== null);
        f.oldestUpdatePrDays = known.length ? Math.max(...known) : null;
        byRepo.set(r, f);
      });
    } catch (e) {
      for (const r of chunk) errors.set(r, (e as Error)?.message ?? 'error');
    }
  }
  return { byRepo, errors };
}

export { emptyFreshness };
