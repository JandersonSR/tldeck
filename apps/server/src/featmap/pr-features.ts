// Which features (from the FEAT_MAPS brains) each merged PR touched:
// 1. its changed files against the feature's code paths (repos.md), when the brain lists them;
// 2. otherwise its text (title, branch, issue) against the packs, as the agents' feature search does.
// Read-only: GitHub GraphQL for the changed files (cached per PR: a merged PR does not change).
import { parsePrUrl } from '../agents/context.js';
import { fetchPrFiles, type PrRef } from '../risk/github-files.js';
import type { GitHubClient } from '../sources/github.js';
import { featuresForFiles, repoName } from './paths.js';
import type { FeatMapRegistry } from './registry.js';

export interface FeaturePr { url: string; repo?: string | undefined; title?: string | undefined; head?: string | undefined; issueTitle?: string | undefined }

export interface FeatureInfo { key: string; id: string; title: string; map: string }

export interface PrFeatures {
  byUrl: Map<string, string[]>;
  features: Map<string, FeatureInfo>;
  /** How many PRs were placed by changed files and by text. */
  via: { files: number; text: number };
  /** Set when the changed files could not be read (no GitHub, API error). */
  filesError?: string | undefined;
}

/** Fields whose match is specific enough to place a PR by text (summary/domain/repo alone are not). */
const STRONG = new Set(['id', 'title', 'keywords']);

export class PrFeatureMapper {
  private files = new Map<string, string[]>();

  constructor(private readonly registry: FeatMapRegistry, private readonly gh: GitHubClient | undefined) {}

  get configured(): boolean { return this.registry.names.length > 0; }

  async map(prs: FeaturePr[]): Promise<PrFeatures> {
    const { packs } = await this.registry.all();
    const features = new Map(packs.map(p => [`${p.map}:${p.id}`, { key: `${p.map}:${p.id}`, id: p.id, title: p.title, map: p.map }] as const));
    const index = await this.registry.featurePaths();
    const filesError = await this.loadFiles(prs, index);

    const byUrl = new Map<string, string[]>();
    const via = { files: 0, text: 0 };
    for (const p of prs) {
      const files = this.files.get(p.url);
      let keys = p.repo && files ? featuresForFiles(index, p.repo, files) : [];
      if (keys.length) via.files++;
      else {
        const query = [p.title, p.head?.replace(/[/_-]+/g, ' '), p.issueTitle].filter(Boolean).join(' ');
        const hit = query ? (await this.registry.search(query, { repo: p.repo?.split('/').pop(), limit: 1 })).hits[0] : undefined;
        keys = hit && hit.matched.some(m => STRONG.has(m)) ? [`${hit.pack.map}:${hit.pack.id}`] : [];
        if (keys.length) via.text++;
      }
      byUrl.set(p.url, keys);
    }
    return { byUrl, features, via, filesError };
  }

  /** Reads the changed files of the PRs not cached yet, only in repositories some feature has paths for. */
  private async loadFiles(prs: FeaturePr[], index: Map<string, Array<{ repo: string }>>): Promise<string | undefined> {
    const repos = new Set([...index.values()].flat().map(l => l.repo));
    const refs: PrRef[] = [];
    for (const p of prs) {
      if (this.files.has(p.url)) continue;
      const ref = parsePrUrl(p.url);
      if (ref && repos.has(repoName(ref.repo))) refs.push(ref);
    }
    if (!refs.length) return undefined;
    if (!this.gh) return 'GitHub not configured';
    try {
      for (const info of await fetchPrFiles(this.gh, refs)) this.files.set(info.url, info.files);
      return undefined;
    } catch (e) {
      return (e as Error).message.split('\n')[0];
    }
  }
}
