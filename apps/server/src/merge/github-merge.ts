// Live merge state of one PR (GraphQL, validated with Zod). Read-only: the merge itself is a separate PUT.
import { z } from 'zod';
import type { GitHubClient } from '../sources/github.js';

export type MergeMethod = 'squash' | 'merge' | 'rebase';

export interface MergeState {
  url: string; title: string; state: 'OPEN' | 'CLOSED' | 'MERGED'; isDraft: boolean;
  base: string; head: string; headSha: string;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  mergeStateStatus: string | null;
  reviewDecision: string | null;
  author: string | null;
  /** Reviews in chronological order (the last 50). */
  reviews: Array<{ state: string; author: string | null }>;
  lastCommitOid: string | null;
  /** statusCheckRollup.state of the last commit; null when there are no checks. */
  rollup: string | null;
  defaultMethod: MergeMethod;
  allowed: Record<MergeMethod, boolean>;
}

const Actor = z.object({ login: z.string() }).nullable();
const Schema = z.object({
  repository: z.object({
    viewerDefaultMergeMethod: z.enum(['MERGE', 'SQUASH', 'REBASE']),
    squashMergeAllowed: z.boolean(), mergeCommitAllowed: z.boolean(), rebaseMergeAllowed: z.boolean(),
    pullRequest: z.object({
      url: z.string(), title: z.string(), state: z.enum(['OPEN', 'CLOSED', 'MERGED']), isDraft: z.boolean(),
      baseRefName: z.string(), headRefName: z.string(), headRefOid: z.string(),
      mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']),
      mergeStateStatus: z.string().nullable().optional(),
      reviewDecision: z.string().nullable(),
      author: Actor,
      reviews: z.object({ nodes: z.array(z.object({ state: z.string(), author: Actor })) }),
      commits: z.object({ nodes: z.array(z.object({ commit: z.object({
        oid: z.string(), statusCheckRollup: z.object({ state: z.string() }).nullable(),
      }) })) }),
    }).nullable(),
  }).nullable(),
});

const QUERY = `query($owner: String!, $repo: String!, $n: Int!) {
  repository(owner: $owner, name: $repo) {
    viewerDefaultMergeMethod squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed
    pullRequest(number: $n) {
      url title state isDraft baseRefName headRefName headRefOid mergeable mergeStateStatus reviewDecision
      author { login }
      reviews(last: 50) { nodes { state author { login } } }
      commits(last: 1) { nodes { commit { oid statusCheckRollup { state } } } }
    }
  }
}`;

export async function fetchMergeState(gh: GitHubClient, owner: string, repo: string, n: number): Promise<MergeState> {
  const d = await gh.graphql(QUERY, { owner, repo, n }, Schema);
  const r = d.repository;
  const pr = r?.pullRequest;
  if (!r || !pr) throw Object.assign(new Error('PR not found'), { statusCode: 404 });
  const last = pr.commits.nodes[0]?.commit;
  return {
    url: pr.url, title: pr.title, state: pr.state, isDraft: pr.isDraft,
    base: pr.baseRefName, head: pr.headRefName, headSha: pr.headRefOid,
    mergeable: pr.mergeable, mergeStateStatus: pr.mergeStateStatus ?? null, reviewDecision: pr.reviewDecision,
    author: pr.author?.login ?? null,
    reviews: pr.reviews.nodes.map(x => ({ state: x.state, author: x.author?.login ?? null })),
    lastCommitOid: last?.oid ?? null, rollup: last?.statusCheckRollup?.state ?? null,
    defaultMethod: r.viewerDefaultMergeMethod.toLowerCase() as MergeMethod,
    allowed: { squash: r.squashMergeAllowed, merge: r.mergeCommitAllowed, rebase: r.rebaseMergeAllowed },
  };
}
