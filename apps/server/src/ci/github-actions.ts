// GitHub Actions runs of one repository (read-only REST, up to 3 pages of 100).
import { z } from 'zod';
import type { GitHubClient } from '../sources/github.js';

const Run = z.object({
  id: z.number(),
  name: z.string().nullish(),
  workflow_id: z.number(),
  status: z.string().nullish(),
  conclusion: z.string().nullish(),
  run_attempt: z.number().nullish(),
  created_at: z.string(),
  run_started_at: z.string().nullish(),
  updated_at: z.string().nullish(),
  head_branch: z.string().nullish(),
});
export type CiRun = z.infer<typeof Run>;
const Page = z.object({ workflow_runs: z.array(Run) });

export const MAX_PAGES = 3;

export async function fetchRuns(gh: Pick<GitHubClient, 'rest'>, repo: string, lookbackDays: number, now = Date.now()): Promise<CiRun[]> {
  const day = new Date(now - lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const out: CiRun[] = [];
  for (let p = 1; p <= MAX_PAGES; p++) {
    const page = await gh.rest('GET', `/repos/${repo}/actions/runs?per_page=100&created=>=${day}&page=${p}`, Page);
    out.push(...page.workflow_runs);
    if (page.workflow_runs.length < 100) break;
  }
  return out;
}
