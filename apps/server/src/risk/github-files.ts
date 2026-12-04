// Reads size, base, head SHA and the first 100 changed paths of PRs, 10 per GraphQL request (aliases).
import { z } from 'zod';
import type { GitHubClient } from '../sources/github.js';

export const FILES_PAGE = 100;
const BATCH = 10;

export interface PrFilesInfo {
  url: string; headSha: string; base: string; head: string; title: string; body: string; author?: string;
  additions: number; deletions: number; changedFiles: number;
  files: string[];
  /** More than 100 files: the list is partial. */
  truncated: boolean;
}

const PrNode = z.object({
  url: z.string(),
  headRefOid: z.string(), baseRefName: z.string(), headRefName: z.string(),
  additions: z.number(), deletions: z.number(), changedFiles: z.number(),
  title: z.string(), body: z.string().nullable().optional(),
  author: z.object({ login: z.string() }).nullable().optional(),
  files: z.object({ nodes: z.array(z.object({ path: z.string() })) }).nullable().optional(),
});
const Alias = z.object({ pullRequest: PrNode.nullable() }).nullable();

const FIELDS = `pullRequest(number:$n#){url headRefOid baseRefName headRefName additions deletions changedFiles title body author{login} files(first:${FILES_PAGE}){nodes{path}}}`;

export interface PrRef { owner: string; repo: string; number: number }

export async function fetchPrFiles(gh: GitHubClient, refs: PrRef[]): Promise<PrFilesInfo[]> {
  const out: PrFilesInfo[] = [];
  for (let i = 0; i < refs.length; i += BATCH) {
    const chunk = refs.slice(i, i + BATCH);
    const decl = chunk.map((_, j) => `$o${j}:String!,$r${j}:String!,$n${j}:Int!`).join(',');
    const body = chunk.map((_, j) => `p${j}:repository(owner:$o${j},name:$r${j}){${FIELDS.replace('$n#', `$n${j}`)}}`).join('\n');
    const vars: Record<string, unknown> = {};
    chunk.forEach((c, j) => { vars[`o${j}`] = c.owner; vars[`r${j}`] = c.repo; vars[`n${j}`] = c.number; });
    const shape = z.object(Object.fromEntries(chunk.map((_, j) => [`p${j}`, Alias])));
    const data = await gh.graphql(`query(${decl}){${body}}`, vars, shape) as Record<string, z.infer<typeof Alias>>;
    for (let j = 0; j < chunk.length; j++) {
      const pr = data[`p${j}`]?.pullRequest;
      if (!pr) continue;
      const files = (pr.files?.nodes ?? []).map(n => n.path);
      out.push({
        url: pr.url, headSha: pr.headRefOid, base: pr.baseRefName, head: pr.headRefName, title: pr.title, body: pr.body ?? '',
        ...(pr.author?.login ? { author: pr.author.login } : {}),
        additions: pr.additions, deletions: pr.deletions, changedFiles: pr.changedFiles,
        files, truncated: pr.changedFiles > files.length,
      });
    }
  }
  return out;
}
