// Authorize merge from the deck. Never automatic: a merge happens only after the owner clicks, with a
// single-use token bound to url|sha|method|expiry. The head SHA is checked again right before the PUT,
// and sent to GitHub so a push after the review makes GitHub refuse the merge.
import crypto from 'node:crypto';
import { ObjectId, type Document } from 'mongodb';
import { z } from 'zod';
import { parsePrUrl } from '../agents/context.js';
import { isProductionBase } from '../agents/dispatcher.js';
import type { Config } from '../config.js';
import type { AttentionItem, AttentionSource, Log, Mask } from '../insights/contracts.js';
import { deckRoute, makeAlert, type AlertHub } from '../notify/alert-hub.js';
import type { GitHubClient } from '../sources/github.js';
import { PrsRepo } from '../store/prs-repo.js';
import type { DeckStore } from '../store/store.js';
import { fetchMergeState, type MergeMethod, type MergeState } from './github-merge.js';
import { evaluate, type MergeReason } from './rules.js';

const TOKEN_TTL_MS = 5 * 60_000;
const PutResult = z.object({ sha: z.string().optional(), merged: z.boolean(), message: z.string() });

export interface MergeCheck {
  url: string; title: string; base: string; head: string; sha: string;
  method: MergeMethod | null; ready: boolean; reasons: MergeReason[];
  checks: string | null; approval: 'approved' | 'changes_requested' | 'review_required' | 'none';
  token?: string; expiresAt?: string;
}
export interface MergeCandidate { url: string; title: string; repo: string; number: number; base: string }
export interface MergeAuditDoc {
  at: Date; prUrl: string; repo: string; number: number; base: string; expectedSha: string; method: MergeMethod;
  result: 'merged' | 'refused' | 'error'; reasons: MergeReason[]; mergedSha?: string; error?: string;
}

/** A refusal the route turns into 409 {error, reasons} (403 when GitHub denies the token). */
export class MergeRefused extends Error {
  constructor(message: string, readonly reasons: MergeReason[], readonly statusCode: 409 | 403 = 409) { super(message); }
}
const httpError = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

export class MergeService implements AttentionSource {
  private readonly secret = crypto.randomBytes(32);
  /** token -> expiry (ms). A token is marked here BEFORE any network call, so it works once. */
  private readonly used = new Map<string, number>();
  private readonly locks = new Set<string>();

  constructor(
    readonly cfg: Config, readonly store: DeckStore, readonly gh: GitHubClient | undefined, readonly mask: Mask,
    readonly log: Log, readonly hub: Pick<AlertHub, 'send'>, readonly onMerged: () => void,
  ) {}

  start(): void {}
  stop(): void {}

  private sign(url: string, sha: string, method: string, exp: number): string {
    const mac = crypto.createHmac('sha256', this.secret).update(`${url}|${sha}|${method}|${exp}`).digest('hex');
    return `${exp}.${mac}`;
  }

  private tokenValid(token: string, url: string, sha: string, method: string): boolean {
    const exp = Number(token.split('.')[0]);
    if (!Number.isFinite(exp) || exp < Date.now()) return false;
    const want = Buffer.from(this.sign(url, sha, method, exp));
    const got = Buffer.from(token);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }

  private async state(url: string): Promise<{ s: MergeState; owner: string; repo: string; number: number }> {
    const p = parsePrUrl(url);
    if (!p) throw httpError('invalid PR URL', 400);
    if (!this.gh) throw httpError('GitHub is not configured', 503);
    return { s: await fetchMergeState(this.gh, p.owner, p.repo, p.number), owner: p.owner, repo: p.repo, number: p.number };
  }

  /** Live read + rules. When ready, hands out a 5-minute single-use token for exactly this SHA and method. */
  async check(url: string): Promise<MergeCheck> {
    const { s } = await this.state(url);
    const ev = evaluate(s, this.cfg);
    const out: MergeCheck = {
      url: s.url, title: this.mask(s.title).text, base: s.base, head: s.head, sha: s.headSha,
      method: ev.method, ready: ev.ready, reasons: ev.reasons, checks: s.rollup,
      approval: s.reviewDecision === 'APPROVED' ? 'approved' : s.reviewDecision === 'CHANGES_REQUESTED' ? 'changes_requested'
        : s.reviewDecision === 'REVIEW_REQUIRED' ? 'review_required' : 'none',
    };
    if (ev.ready && ev.method) {
      const exp = Date.now() + TOKEN_TTL_MS;
      out.token = this.sign(s.url, s.headSha, ev.method, exp);
      out.expiresAt = new Date(exp).toISOString();
    }
    return out;
  }

  private async audit(doc: MergeAuditDoc): Promise<void> {
    try {
      await this.store.connect();
      const clean = { ...doc, ...(doc.error ? { error: this.mask(doc.error).text } : {}) };
      await this.store.collection<Document>('deck_merge_audit').insertOne({ _id: new ObjectId(), ...clean } as never);
    } catch (e) { this.log.warn({ err: { name: (e as Error).name } }, 'merge audit failed'); }
  }

  async merge(input: { url: string; sha: string; method: MergeMethod; token: string }): Promise<{ merged: true; sha: string }> {
    const { url, sha, method, token } = input;
    if (!this.cfg.merge.enabled) throw httpError('merge from the deck is disabled', 403);
    if (!this.tokenValid(token, url, sha, method)) throw httpError('invalid or expired merge token', 403);
    const now = Date.now();
    for (const [tk, exp] of this.used) if (exp < now) this.used.delete(tk);
    if (this.used.has(token)) throw httpError('merge token already used', 403);
    this.used.set(token, Number(token.split('.')[0]));
    if (this.locks.has(url)) throw httpError('a merge of this PR is already running', 409);
    this.locks.add(url);
    try {
      return await this.run(url, sha, method);
    } finally { this.locks.delete(url); }
  }

  private async run(url: string, sha: string, method: MergeMethod): Promise<{ merged: true; sha: string }> {
    const { s, owner, repo, number } = await this.state(url);
    const base = { at: new Date(), prUrl: s.url, repo: `${owner}/${repo}`, number, base: s.base, expectedSha: sha, method };
    const ev = evaluate(s, this.cfg, sha);
    if (!ev.ready || ev.method !== method) {
      const reasons: MergeReason[] = ev.method !== method && !ev.reasons.includes('method_not_allowed') ? [...ev.reasons, 'method_not_allowed'] : ev.reasons;
      await this.audit({ ...base, result: 'refused', reasons });
      throw new MergeRefused('the PR is no longer ready to merge', reasons);
    }
    let r: z.infer<typeof PutResult>;
    try {
      r = await this.gh!.rest('PUT', `/repos/${owner}/${repo}/pulls/${number}/merge`, PutResult, { sha, merge_method: method });
    } catch (e) {
      const err = e as Error & { statusCode?: number };
      if (/^GitHub 403/.test(err.message)) {
        await this.audit({ ...base, result: 'error', reasons: ['token_permission'], error: err.message });
        throw new MergeRefused('the GitHub token cannot merge this PR', ['token_permission'], 403);
      }
      if (err.statusCode === 409) {
        await this.audit({ ...base, result: 'refused', reasons: ['not_mergeable'], error: err.message });
        throw new MergeRefused('GitHub refused the merge', ['not_mergeable']);
      }
      await this.audit({ ...base, result: 'error', reasons: [], error: err.message });
      throw e;
    }
    if (!r.merged) {
      await this.audit({ ...base, result: 'error', reasons: [], error: r.message });
      throw httpError('GitHub did not merge the PR', 502);
    }
    await this.audit({ ...base, result: 'merged', reasons: [], mergedSha: r.sha ?? sha });
    void this.hub.send(makeAlert({
      kind: 'merge_done', title: 'PR merged', body: this.mask(s.title).text, tag: `merge_done:${s.url}`, url: deckRoute('deploy'),
    })).catch(() => undefined);
    this.onMerged();
    return { merged: true, sha: r.sha ?? sha };
  }

  /** Open, non-draft PRs waiting for approvals on a non-production base. No live call. */
  async candidates(): Promise<MergeCandidate[]> {
    if (!this.cfg.merge.enabled || !this.store.configured) return [];
    await this.store.connect();
    const out = new Map<string, MergeCandidate>();
    for (const issue of await new PrsRepo(this.store).list()) {
      for (const p of issue.prs) {
        if (p.state !== 'open' || p.status !== 'waiting_approves' || p.isDraft || !p.base || !p.repo || !p.number) continue;
        if (isProductionBase(p.base, this.cfg.deploy.prodBranches) || !parsePrUrl(p.url)) continue;
        out.set(p.url, { url: p.url, title: p.title, repo: p.repo, number: p.number, base: p.base });
      }
    }
    return [...out.values()];
  }

  async auditList(limit = 50): Promise<Array<MergeAuditDoc & { _id: string }>> {
    if (!this.store.configured) return [];
    await this.store.connect();
    const rows = await this.store.collection<Document>('deck_merge_audit').find({}).sort({ at: -1 }).limit(limit).toArray();
    return rows.map(r => ({ ...(r as unknown as MergeAuditDoc), _id: String(r._id) }));
  }

  async attention(): Promise<AttentionItem[]> {
    return (await this.candidates()).slice(0, 5).map(c => ({
      id: `merge_ready:${c.url}`, kind: 'merge_ready' as const, tone: 'warning' as const,
      vars: { title: this.mask(c.title).text }, to: 'deploy' as const, url: c.url,
    }));
  }
}
