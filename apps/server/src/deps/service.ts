// Dependency and secret-scanning health (read-only GitHub). Counts only; secret values are never read or stored.
import type { CiService } from '../ci/service.js';
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, DepsRepoHealth, DepsSummary, Log, Mask, ServiceDirectory } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import { deckRoute, makeAlert } from '../notify/alert-hub.js';
import type { GitHubClient } from '../sources/github.js';
import type { DeckStore } from '../store/store.js';
import { emptyFreshness, fetchDependabot, fetchFreshness, fetchSecretAlerts } from './github-security.js';
import { attentionFor, newSecretAlerts, summarize } from './rules.js';

export const MAX_REPOS = 20;

export interface DepsView { summary: DepsSummary; repos: DepsRepoHealth[]; lastRefresh?: string; errors: string[]; releaseStaleDays?: number }

type Doc = DepsRepoHealth & { _id: string };

export class DepsService implements AttentionSource {
  private timer: NodeJS.Timeout | undefined;
  private rows: DepsRepoHealth[] = [];
  private errors: string[] = [];
  private lastRefresh: string | undefined;
  private running: Promise<void> | undefined;

  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly gh: GitHubClient | undefined,
    readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log,
    readonly deps: { catalog: Pick<ServiceDirectory, 'repos'>; ci: Pick<CiService, 'resolveRepos'> },
  ) {}

  start(): void {
    if (this.timer || !this.gh) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), Math.max(1, this.cfg.deps.pollMin) * 60_000);
    this.timer.unref?.();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  private async resolveRepos(): Promise<string[]> {
    const fromCatalog = [...new Set(this.deps.catalog.repos())];
    const repos = fromCatalog.length ? fromCatalog : await this.deps.ci.resolveRepos();
    return [...new Set(repos)].slice(0, MAX_REPOS);
  }

  refresh(): Promise<void> {
    this.running ??= this.doRefresh().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async doRefresh(): Promise<void> {
    if (!this.gh) return;
    const gh = this.gh;
    let repos: string[];
    try { repos = await this.resolveRepos(); } catch (e) { this.errors = [this.mask((e as Error).message).text]; return; }
    const errors: string[] = [];
    const fresh = await fetchFreshness(gh, repos).catch(() => ({ byRepo: new Map(), errors: new Map<string, string>() }));
    const col = this.store.collection<Doc>('deck_deps_health');
    const prevById = new Map(this.rows.map(r => [r.repo, r]));
    const rows: DepsRepoHealth[] = [];
    const day = new Date().toISOString().slice(0, 10);
    for (const repo of repos) {
      const [owner, name] = repo.split('/');
      if (!owner || !name) continue;
      try {
        const [dependabot, secrets] = [await fetchDependabot(gh, owner, name, this.mask), await fetchSecretAlerts(gh, owner, name, this.mask)];
        const row: DepsRepoHealth = { repo, at: new Date().toISOString(), dependabot, secrets, freshness: fresh.byRepo.get(repo) ?? emptyFreshness() };
        const fe = fresh.errors.get(repo);
        if (fe) errors.push(`${repo}: ${this.mask(fe).text}`);
        for (const s of [dependabot, secrets]) if (s.state === 'error' && s.reason) errors.push(`${repo}: ${s.reason}`);
        const prev = prevById.get(repo) ?? ((await col.findOne({ _id: repo } as never)) as DepsRepoHealth | null) ?? undefined;
        await col.updateOne({ _id: repo } as never, { $set: row } as never, { upsert: true });
        rows.push(row);
        if (dependabot.state === 'ok' && dependabot.counts.critical > 0) {
          void this.hub.send(makeAlert({
            kind: 'deps_health', title: repo, body: `critical: ${dependabot.counts.critical}, high: ${dependabot.counts.high}`,
            tag: `deps:${repo}:${day}`, url: deckRoute('catalog'),
          })).catch(() => undefined);
        }
        if (secrets.state === 'ok' && newSecretAlerts(prev?.secrets, secrets)) {
          void this.hub.send(makeAlert({
            kind: 'secret_alert', title: repo, body: `open secret scanning alerts: ${secrets.open}`,
            tag: `secrets:${repo}:${secrets.open}`, url: deckRoute('catalog'),
          })).catch(() => undefined);
        }
      } catch (e) {
        errors.push(`${repo}: ${this.mask((e as Error).message).text}`);
        this.log.warn({ repo }, 'deps refresh failed');
      }
    }
    this.rows = rows; this.errors = errors; this.lastRefresh = new Date().toISOString();
  }

  summary(): DepsSummary { return summarize(this.rows, !!this.gh); }
  view(): DepsView {
    return {
      summary: this.summary(), repos: this.rows, errors: this.errors, releaseStaleDays: this.cfg.deps.releaseStaleDays,
      ...(this.lastRefresh ? { lastRefresh: this.lastRefresh } : {}),
    };
  }
  async attention(): Promise<AttentionItem[]> { return attentionFor(this.rows, this.cfg.deps.warnSeverity); }
}
