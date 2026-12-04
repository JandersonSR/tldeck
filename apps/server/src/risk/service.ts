// Review routing by risk: scores each open PR (size, hot files, incidents, production base, critical paths…)
// and stores the result in deck_pr_risk. Process signal only: it never judges people.
import { parsePrUrl } from '../agents/context.js';
import type { Config } from '../config.js';
import type { FeatMapRegistry } from '../featmap/registry.js';
import type { AttentionItem, AttentionSource, Log, Mask, PrRiskDoc, RiskSummary } from '../insights/contracts.js';
import { GitHubClient } from '../sources/github.js';
import type { SyncService } from '../sync/service.js';
import { PrsRepo } from '../store/prs-repo.js';
import type { DeckStore } from '../store/store.js';
import { fetchPrFiles, type PrFilesInfo, type PrRef } from './github-files.js';
import { scoreRisk, type RiskRules } from './score.js';

const DAY = 86_400_000;
/** Stored doc: `open` is false once the PR is no longer open (missing = open). */
type Stored = PrRiskDoc & { open?: boolean };

export class RiskService implements AttentionSource {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private readonly gh: GitHubClient | undefined;

  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly sync: SyncService,
    readonly featMaps: FeatMapRegistry, readonly mask: Mask, readonly log: Log,
    gh?: GitHubClient,
  ) {
    this.gh = gh ?? (cfg.github.org ? new GitHubClient({ token: cfg.github.token, login: cfg.github.login }) : undefined);
  }

  private get col() { return this.store.collection<Stored>('deck_pr_risk'); }

  start(): void {
    if (this.timer || !this.gh) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.cfg.limits.pollIntervalMin * 60_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One PR, or undefined when it was never scored. */
  async get(url: string): Promise<PrRiskDoc | undefined> {
    const d = await this.col.findOne({ url });
    return d ? clean(d) : undefined;
  }

  /** Open PRs, riskiest first. */
  async open(): Promise<PrRiskDoc[]> {
    const docs = await this.col.find({}).limit(2000).toArray();
    return docs.filter(d => d.open !== false && !d.mergedAt).map(clean).sort((a, b) => b.score - a.score);
  }

  async summary(): Promise<RiskSummary> {
    const open = await this.open();
    return {
      open: open.length, high: open.filter(d => d.level === 'high').length,
      items: open.slice(0, 20).map(d => ({ url: d.url, title: d.title, repo: d.repo, level: d.level, score: d.score })),
    };
  }

  async attention(): Promise<AttentionItem[]> {
    const open = await this.open();
    return open.filter(d => d.level === 'high').map(d => ({
      id: `risk:${d.url}`, kind: 'risk_owner_review' as const, tone: 'warning' as const,
      vars: { title: d.title, repo: d.repo, number: d.number, score: d.score }, to: 'deploy' as const, url: d.url,
    }));
  }

  /** Re-scores PRs whose head changed. Never overlaps itself; errors are logged, not thrown. */
  refresh(): Promise<void> {
    this.running ??= this.run().catch(e => {
      this.log.warn({ err: this.mask(String((e as Error)?.message ?? e)).text }, 'risk: refresh failed');
    }).finally(() => { this.running = undefined; });
    return this.running;
  }

  private async run(): Promise<void> {
    if (!this.gh) return;
    const tracked = (await new PrsRepo(this.store).list()).flatMap(i => i.prs);
    const openUrls = new Set<string>();
    for (const r of this.sync.reviews) openUrls.add(r.url);
    for (const p of tracked) if (p.state === 'open') openUrls.add(p.url);
    const mergedAt = new Map(tracked.filter(p => p.state === 'merged' && p.mergedAt).map(p => [p.url, p.mergedAt!] as const));

    const existing = await this.col.find({ url: { $in: [...openUrls, ...mergedAt.keys()] } }).toArray();
    const byUrl = new Map(existing.map(d => [d.url, d] as const));
    const now = new Date();

    // Open PRs that disappeared from the open set stop being "open"; merged ones get their date.
    for (const d of await this.col.find({}).limit(2000).toArray()) {
      const m = mergedAt.get(d.url);
      if (m && !d.mergedAt) await this.col.updateOne({ url: d.url }, { $set: { mergedAt: m, open: false } });
      else if (d.open !== false && !d.mergedAt && !openUrls.has(d.url)) await this.col.updateOne({ url: d.url }, { $set: { open: false } });
    }

    const refs: PrRef[] = [];
    for (const url of openUrls) { const p = parsePrUrl(url); if (p) refs.push(p); }
    if (!refs.length) return;
    const infos = await fetchPrFiles(this.gh, refs);

    const [hotCounts, incidentFiles, merged] = await Promise.all([this.hotCounts(now), this.causeFiles(), this.mergedByAuthor(now)]);
    const rules: RiskRules = {
      ...this.cfg.risk, prodBranches: this.cfg.deploy.prodBranches, featMapsConfigured: this.cfg.paths.featMaps.length > 0,
    };

    for (const info of infos) {
      const prev = byUrl.get(info.url);
      if (prev && prev.headSha === info.headSha && !prev.mergedAt) {
        if (prev.open === false) await this.col.updateOne({ url: info.url }, { $set: { open: true } });
        continue;
      }
      await this.col.updateOne({ url: info.url }, { $set: this.score(info, rules, hotCounts, incidentFiles, merged, now) }, { upsert: true });
    }
  }

  private score(
    info: PrFilesInfo, rules: RiskRules, hot: Map<string, Map<string, Set<string>>>, incidentFiles: Set<string>,
    merged: Map<string, number>, now: Date,
  ): Stored {
    const ref = parsePrUrl(info.url)!;
    const repo = `${ref.owner}/${ref.repo}`;
    const repoHot = hot.get(repo.toLowerCase());
    const hotFiles = info.files.filter(f => [...(repoHot?.get(f) ?? [])].filter(u => u !== info.url).length >= rules.hotMinPrs);
    const result = scoreRisk({
      additions: info.additions, deletions: info.deletions, changedFiles: info.changedFiles, files: info.files, base: info.base,
      text: `${info.title}\n${info.body}\n${info.head}`,
      hotFiles, incidentFiles: info.files.filter(f => incidentFiles.has(`${repo.toLowerCase()}:${f}`)),
      authorMergedPrs: info.author ? merged.get(`${repo.toLowerCase()}:${info.author.toLowerCase()}`) ?? 0 : undefined,
    }, rules);
    return {
      url: info.url, repo, number: ref.number, title: this.mask(info.title).text, headSha: info.headSha, base: info.base,
      ...(info.author ? { author: info.author } : {}),
      files: info.files, additions: info.additions, deletions: info.deletions, changedFiles: info.changedFiles,
      ...result, computedAt: now, mergedAt: null, open: true,
    };
  }

  /** repo -> file -> distinct PR urls that touched it in the last 90 days. */
  private async hotCounts(now: Date): Promise<Map<string, Map<string, Set<string>>>> {
    const docs = await this.col.find({ computedAt: { $gte: new Date(now.getTime() - 90 * DAY) } }).limit(5000).toArray();
    const out = new Map<string, Map<string, Set<string>>>();
    for (const d of docs) {
      const files = out.get(d.repo.toLowerCase()) ?? new Map<string, Set<string>>();
      for (const f of d.files) (files.get(f) ?? files.set(f, new Set()).get(f)!).add(d.url);
      out.set(d.repo.toLowerCase(), files);
    }
    return out;
  }

  /** "repo:path" of every file of a PR cited as the cause of an incident. */
  private async causeFiles(): Promise<Set<string>> {
    const incidents = await this.store.collection<{ causeChanges?: string[] }>('deck_incidents').find({}).limit(1000).toArray();
    const urls = [...new Set(incidents.flatMap(i => i.causeChanges ?? []))];
    if (!urls.length) return new Set();
    const docs = await this.col.find({ url: { $in: urls } }).toArray();
    return new Set(docs.flatMap(d => d.files.map(f => `${d.repo.toLowerCase()}:${f}`)));
  }

  /** "repo:login" -> merged PRs in the last 180 days. */
  private async mergedByAuthor(now: Date): Promise<Map<string, number>> {
    const since = new Date(now.getTime() - 180 * DAY);
    const issues = await this.store.collection<{ prs: Array<{ url: string; repo?: string; author?: string; state: string; mergedAt?: Date | null }> }>('deck_prs')
      .find({ 'prs.mergedAt': { $gte: since } }).limit(5000).toArray();
    const seen = new Set<string>();
    const out = new Map<string, number>();
    for (const i of issues) {
      for (const p of i.prs) {
        if (p.state !== 'merged' || !p.author || !p.repo || !p.mergedAt || new Date(p.mergedAt) < since || seen.has(p.url)) continue;
        seen.add(p.url);
        const key = `${p.repo.toLowerCase()}:${p.author.toLowerCase()}`;
        out.set(key, (out.get(key) ?? 0) + 1);
      }
    }
    return out;
  }
}

function clean(d: Stored): PrRiskDoc {
  const { open: _open, _id, ...rest } = d as Stored & { _id?: unknown };
  void _open; void _id;
  return rest;
}
