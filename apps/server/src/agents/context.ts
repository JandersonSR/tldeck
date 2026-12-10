// Shared context for agent runs: configuration, cost limits, live log and the lifecycle
// of the Claude process (start, follow, cancel). The review, task and eval services use this context.
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import type { Config, SkillRole } from '../config.js';
import type { FeatMapRegistry } from '../featmap/registry.js';
import type { MaskResult } from '../privacy/mask.js';
import type { GitHubClient } from '../sources/github.js';
import type { DeckStore } from '../store/store.js';
import { runClaude, type RunEvent, type RunHandle } from './claude-runner.js';
import { readSkill } from './kit.js';
import { limitReason, startOfLocalDay } from './limits.js';
import { isNoLlmTraceRepo } from './no-llm-trace.js';
import { RunsRepo, type RunLogEntry, type TaskPhase, type TaskState } from './runs-repo.js';

export type Mask = (s: string) => MaskResult;
export type RunResult = Awaited<RunHandle['promise']>;

/** A task changed phase (planning, awaiting_approval, implementing, verifying, ready, pr_opened, discarded, failed). */
export interface PhaseEvent { runId: string; phase: TaskPhase; task: TaskState }
export type PhaseListener = (e: PhaseEvent) => void | Promise<void>;

const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/;
export function parsePrUrl(url: string): { owner: string; repo: string; number: number } | undefined {
  const m = url.match(PR_URL);
  return m ? { owner: m[1]!, repo: m[2]!, number: Number(m[3]) } : undefined;
}

// Review: read-only. The agent cannot post anything (gh api, review, comment, merge and push are denied).
export const REVIEW_TOOLS = ['Read', 'Grep', 'Glob', 'Bash'];
export const REVIEW_ALLOWED = ['Read', 'Grep', 'Glob', 'Bash(gh pr view:*)', 'Bash(gh pr diff:*)', 'Bash(gh pr checks:*)', 'mcp__feat-map'];
export const ALWAYS_DENIED = [
  'Bash(gh api:*)', 'Bash(gh pr review:*)', 'Bash(gh pr comment:*)', 'Bash(gh pr merge:*)', 'Bash(gh pr close:*)',
  'Bash(gh pr edit:*)', 'Bash(gh issue:*)', 'Bash(git push:*)', 'Bash(curl:*)', 'Bash(wget:*)', 'WebFetch', 'WebSearch',
];

export class AgentContext {
  readonly runs: RunsRepo;
  readonly active = new Map<string, RunHandle>();

  constructor(
    readonly cfg: Config,
    readonly store: DeckStore,
    readonly gh: GitHubClient | undefined,
    readonly featMaps: FeatMapRegistry,
    readonly mask: Mask,
    readonly log: FastifyBaseLogger,
  ) {
    this.runs = new RunsRepo(store);
  }

  skill(role: SkillRole): string | undefined {
    return readSkill(this.cfg, role);
  }

  /** True when any of the names (repo, slug or folder) is on NO_LLM_TRACE_REPOS. */
  isNoLlmTrace(...names: Array<string | undefined>): boolean {
    return isNoLlmTraceRepo(names, this.cfg.noLlmTrace.patterns);
  }

  mcpConfig(): Record<string, unknown> | undefined {
    const kit = this.cfg.paths.skillsKit;
    const server = kit && path.join(kit, 'mcp', 'feat-map', 'server.mjs');
    return server && fs.existsSync(server) ? { 'feat-map': { command: 'node', args: [server] } } : undefined;
  }

  /** Local repo folder: REPOS (slug) or <REPOS_ROOT>/<name>. */
  resolveRepoPath(repoName: string): string | undefined {
    const name = repoName.split('/').pop()!;
    const mapped = this.cfg.paths.repos.find(r => r.slug.toLowerCase() === name.toLowerCase());
    if (mapped && fs.existsSync(mapped.path)) return mapped.path;
    const guess = path.join(this.cfg.paths.reposRoot, name);
    return fs.existsSync(path.join(guess, '.git')) ? guess : undefined;
  }

  async checkLimits(): Promise<void> {
    await this.store.connect();
    const today = await this.runs.countSince(startOfLocalDay(Date.now(), this.cfg.team.tzOffsetMin));
    const reason = limitReason({ running: this.active.size, maxConcurrent: this.cfg.limits.maxConcurrent, today, maxDaily: this.cfg.limits.maxDailyRuns });
    if (reason) throw Object.assign(new Error(reason), { statusCode: 429 });
  }

  /** Feature packs for the prompt: only packs of the target repo (a pack that merely shares words with the title is noise). */
  async featContext(query: string, repo: string): Promise<string | undefined> {
    const hits = (await this.featMaps.search(query, { repo, limit: 3 })).hits.filter(h => h.matched.includes('repo alvo'));
    if (!hits.length) return undefined;
    return hits.map(h => `## ${h.pack.map}:${h.pack.id} — ${h.pack.title}\n${this.mask(this.featMaps.readPack(h.pack).slice(0, 6000)).text}`).join('\n\n');
  }

  requireGh(): GitHubClient {
    if (!this.gh) throw Object.assign(new Error('GitHub not configured'), { statusCode: 503 });
    return this.gh;
  }

  async needStore(): Promise<void> {
    if (!this.store.configured) throw Object.assign(new Error('storage is off (STORAGE=none)'), { statusCode: 503 });
    await this.store.connect();
  }

  // Live log: buffers and writes every second (masked).
  private buffers = new Map<string, RunLogEntry[]>();
  private timers = new Map<string, NodeJS.Timeout>();
  logger(id: string) {
    return (e: RunEvent) => {
      const text = e.type === 'text' ? e.text : e.type === 'tool' ? `${e.name} ${e.input}` : e.type === 'tool_result' ? `${e.ok ? '✓' : '✗'} ${e.text}`
        : e.type === 'denied' ? `negado: ${e.name}` : e.type === 'stderr' ? e.text : `start ${e.model ?? ''}`;
      const list = this.buffers.get(id) ?? [];
      list.push({ at: new Date(), type: e.type, text: this.mask(text).text });
      this.buffers.set(id, list);
      if (!this.timers.has(id)) this.timers.set(id, setTimeout(() => void this.flush(id), 1000));
    };
  }
  async flush(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const entries = this.buffers.get(id) ?? [];
    this.buffers.delete(id);
    await this.runs.appendLog(id, entries).catch(() => undefined);
  }

  /** Runs the agent and calls `done` when it ends (live log, cancellation and active-run count). */
  launch(id: string, spec: Parameters<typeof runClaude>[0], done: (r: RunResult) => Promise<void>): void {
    const handle = runClaude(spec, this.logger(id));
    this.active.set(id, handle);
    void handle.promise.then(async (r) => {
      this.active.delete(id);
      await this.flush(id);
      await done(r);
    }).catch(e => this.log.error({ err: (e as Error).message }, 'failed to finish run'));
  }

  private phaseListeners: PhaseListener[] = [];

  /** Subscribes to task phase changes. Returns the unsubscribe function. */
  onPhase(listener: PhaseListener): () => void {
    this.phaseListeners.push(listener);
    return () => { this.phaseListeners = this.phaseListeners.filter(l => l !== listener); };
  }

  /** Tells the listeners a task changed phase. A listener failure never breaks the run. */
  phaseChanged(runId: string, phase: TaskPhase, task: TaskState): void {
    for (const l of this.phaseListeners) {
      try {
        void Promise.resolve(l({ runId, phase, task })).catch(e => this.log.warn({ err: (e as Error).message }, 'phase listener failed'));
      } catch (e) {
        this.log.warn({ err: (e as Error).message }, 'phase listener failed');
      }
    }
  }

  cancel(id: string): boolean {
    const h = this.active.get(id);
    if (!h) return false;
    h.cancel();
    return true;
  }
}
