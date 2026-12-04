// CI health from GitHub Actions, read-only. In-memory cache; process metrics per workflow, never per person.
import type { Config } from '../config.js';
import { quantile } from '../domain/quantile.js';
import type { AttentionItem, AttentionSource, CiSummary, Log, Mask } from '../insights/contracts.js';
import type { AlertHub } from '../notify/alert-hub.js';
import { deckRoute, makeAlert } from '../notify/alert-hub.js';
import { parsePrUrl } from '../agents/context.js';
import type { GitHubClient } from '../sources/github.js';
import type { DeckStore } from '../store/store.js';
import { fetchRuns } from './github-actions.js';
import { workflowStats, type WorkflowStats } from './stats.js';

export const MAX_REPOS = 20;

export interface CiWorkflowView extends WorkflowStats { repo: string }
export interface CiView extends CiSummary { repos: string[]; workflowStats: CiWorkflowView[]; lastRefresh?: string; errors: string[] }

const EMPTY: CiSummary = { configured: false, workflows: 0, failureRate: null, flakyRuns: 0, p85DurationMs: null, worst: [] };

export class CiService implements AttentionSource {
  private timer: NodeJS.Timeout | undefined;
  private rows: CiWorkflowView[] = [];
  private repos: string[] = [];
  private errors: string[] = [];
  private lastRefresh: string | undefined;
  private running: Promise<void> | undefined;

  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly gh: GitHubClient | undefined,
    readonly hub: Pick<AlertHub, 'send'>, readonly mask: Mask, readonly log: Log,
  ) {}

  start(): void {
    if (this.timer || !this.gh) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), Math.max(1, this.cfg.ci.pollMin) * 60_000);
    this.timer.unref?.();
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  /** CI_REPOS, or the distinct repos of PRs tracked in the last 30 days (max 20). */
  async resolveRepos(): Promise<string[]> {
    if (this.cfg.ci.repos.length) return [...new Set(this.cfg.ci.repos)].slice(0, MAX_REPOS);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const docs = await this.store.collection('deck_prs').find({ archived: { $ne: true }, updatedAt: { $gte: since } }).limit(2000).toArray();
    const set = new Set<string>();
    for (const d of docs) {
      for (const p of ((d as { prs?: Array<{ url?: string; repo?: string }> }).prs ?? [])) {
        const u = p.url ? parsePrUrl(p.url) : undefined;
        const repo = u ? `${u.owner}/${u.repo}` : p.repo;
        if (repo && repo.includes('/')) set.add(repo);
      }
    }
    return [...set].sort().slice(0, MAX_REPOS);
  }

  refresh(): Promise<void> {
    this.running ??= this.doRefresh().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async doRefresh(): Promise<void> {
    if (!this.gh) return;
    const gh = this.gh;
    try { this.repos = await this.resolveRepos(); } catch (e) { this.errors = [this.mask((e as Error).message).text]; return; }
    const rows: CiWorkflowView[] = [];
    const errors: string[] = [];
    for (const repo of this.repos) {
      try {
        const runs = await fetchRuns(gh, repo, this.cfg.ci.lookbackDays);
        for (const s of workflowStats(runs)) rows.push({ ...s, repo });
      } catch (e) {
        errors.push(`${repo}: ${this.mask((e as Error).message).text}`);
        this.log.warn({ repo }, 'CI refresh failed');
      }
    }
    this.rows = rows; this.errors = errors; this.lastRefresh = new Date().toISOString();
    const day = new Date().toISOString().slice(0, 10);
    for (const a of await this.attention()) {
      void this.hub.send(makeAlert({
        kind: 'ci_health', title: String(a.vars.workflow ?? 'CI'), body: `${a.kind}: ${a.vars.repo}`,
        tag: `${a.id}:${day}`, url: deckRoute('metrics'),
      })).catch(() => undefined);
    }
  }

  async summary(): Promise<CiSummary> {
    if (!this.gh) return EMPTY;
    const rated = this.rows.filter(r => r.failureRate !== null);
    const durations = this.rows.map(r => r.p85DurationMs).filter((x): x is number => x !== null);
    const failing = rated.reduce((s, r) => s + r.failureRate! * r.runs, 0);
    const total = rated.reduce((s, r) => s + r.runs, 0);
    return {
      configured: true, workflows: this.rows.length,
      failureRate: total ? failing / total : null,
      flakyRuns: this.rows.reduce((s, r) => s + r.flakyRuns, 0),
      p85DurationMs: quantile(durations, 0.85),
      worst: [...rated].sort((a, b) => b.failureRate! - a.failureRate! || a.workflow.localeCompare(b.workflow))
        .filter(r => r.failureRate! > 0).slice(0, 5)
        .map(r => ({ repo: r.repo, workflow: r.workflow, failureRate: r.failureRate! })),
    };
  }

  async view(): Promise<CiView> {
    const s = await this.summary();
    return {
      ...s, repos: this.repos, workflowStats: this.rows, errors: this.errors,
      ...(this.lastRefresh ? { lastRefresh: this.lastRefresh } : {}),
    };
  }

  async attention(): Promise<AttentionItem[]> {
    const out: AttentionItem[] = [];
    for (const r of this.rows) {
      const key = `${r.repo}:${r.workflowId}`;
      if (r.failureRate !== null && r.failureRate * 100 >= this.cfg.ci.failRateWarn) {
        out.push({ id: `ci_failing:${key}`, kind: 'ci_failing', tone: 'danger', to: 'metrics', vars: { workflow: r.workflow, repo: r.repo, rate: Math.round(r.failureRate * 100) } });
      }
      if (r.flakyRuns >= this.cfg.ci.flakyWarn) {
        out.push({ id: `ci_flaky:${key}`, kind: 'ci_flaky', tone: 'warning', to: 'metrics', vars: { workflow: r.workflow, repo: r.repo, runs: r.flakyRuns } });
      }
    }
    return out;
  }
}
