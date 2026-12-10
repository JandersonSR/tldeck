// Personal daily (Ontem / Hoje) asked through the office, on request only (never scheduled).
// The code gathers the evidence (git log of the owner and recent PRs); the model only formats it. Pure helpers plus the collector.
import path from 'node:path';
import { z } from 'zod';
import { startOfLocalDay } from '../agents/limits.js';
import { listRepoNames } from '../agents/triage.js';
import type { Config } from '../config.js';
import type { GitHubClient } from '../sources/github.js';
import { execCmd } from '../util/exec.js';

const DAY = 86_400_000;
const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export interface Day { date: string; weekday: string; sinceMs: number; untilMs: number }

const localDate = (ms: number, tz: number) => new Date(ms + tz * 60_000).toISOString().slice(0, 10);
const localWeekday = (ms: number, tz: number) => new Date(ms + tz * 60_000).getUTCDay();

/**
 * "Today" is the local day up to now; "yesterday" is the previous business day (back over weekends and holidays:
 * on a Monday it is Friday). The local day is the same as `startOfLocalDay`.
 */
export function dailyWindow(nowMs: number, tzOffsetMin: number, holidays: ReadonlySet<string> = new Set()): { yesterday: Day; today: Day } {
  const start = startOfLocalDay(nowMs, tzOffsetMin).getTime();
  const day = (since: number, until: number): Day => ({ date: localDate(since, tzOffsetMin), weekday: WEEKDAYS[localWeekday(since, tzOffsetMin)]!, sinceMs: since, untilMs: until });
  let y = start - DAY;
  for (let i = 0; i < 31; i++) {
    const dow = localWeekday(y, tzOffsetMin);
    if (dow !== 0 && dow !== 6 && !holidays.has(localDate(y, tzOffsetMin))) break;
    y -= DAY;
  }
  return { yesterday: day(y, y + DAY), today: day(start, nowMs) };
}

/** `Confiança: 4` / `confianca=4/5` in the request: the owner's own confidence (1..5). */
export function confidenceFrom(text: string): number | undefined {
  const m = /confian[cç]a\s*[:=]?\s*([1-5])/i.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** Drops the first word when it is one of the card's prefixes (`daily`, `digest`): it picked the card, it is not part of the request. */
export function stripPrefix(text: string, prefixes: string[]): string {
  const m = /^\s*(\S+)\s*([\s\S]*)$/.exec(text);
  return m && prefixes.includes(m[1]!.toLowerCase()) ? m[2]! : text.trim();
}

/** Output format when the kit has no `daily` skill (SKILL_NAMES). The kit's skill, when present, wins. */
export const DAILY_FALLBACK_FORMAT = [
  'Output format (mandatory; weekday names in Portuguese):',
  '',
  'Bom dia @equipe',
  '',
  '## Ontem - <dia-da-semana> (YYYY-MM-DD)',
  '- ...',
  '',
  '## Hoje - <dia-da-semana> (YYYY-MM-DD)',
  '- ...',
  '',
  '## Bloqueios',
  '- nenhum',
  '',
  'Confiança: N/5',
  '',
  'Short bullets (action + object, with repo and PR number when known), 2-6 per section; an empty section gets one line "— (sem commits/atividade relevante)".',
  '"## Bloqueios" is always present. Do not narrate the process.',
].join('\n');

type Mask = (s: string) => { text: string };
export interface DailyDeps {
  exec?: typeof execCmd | undefined;
  gh?: Pick<GitHubClient, 'rest'> | undefined;
  now: number;
  mask: Mask;
}

const Search = z.object({ items: z.array(z.object({ title: z.string(), html_url: z.string(), state: z.string() })) });

const git = (exec: typeof execCmd, cwd: string, args: string[], timeoutMs = 15_000) => exec('git', args, { cwd, timeoutMs, shell: false });

/**
 * The evidence text for the daily: commits of the owner (yesterday and today, local time) in every repo of REPOS_ROOT / REPOS,
 * plus the owner's recently updated PRs when GitHub is configured. Masked. Throws 'set DAILY_GIT_AUTHOR' when there is no author.
 */
export async function collectDailyEvidence(cfg: Pick<Config, 'daily' | 'paths' | 'github' | 'team'>, deps: DailyDeps): Promise<string> {
  const exec = deps.exec ?? execCmd;
  const tz = cfg.team.tzOffsetMin;
  const author = cfg.daily.gitAuthor ?? (await git(exec, process.cwd(), ['config', '--global', 'user.email'])).stdout.trim();
  if (!author) throw new Error('set DAILY_GIT_AUTHOR');
  const { yesterday, today } = dailyWindow(deps.now, tz, cfg.team.holidays);

  const repos = listRepoNames(cfg).map(name => ({ name, dir: cfg.paths.repos.find(r => r.slug === name)?.path || path.join(cfg.paths.reposRoot, name) }));
  const lines: Record<'y' | 't', string[]> = { y: [], t: [] };
  const since = new Date(yesterday.sinceMs).toISOString();
  const until = new Date(deps.now).toISOString();
  let next = 0;
  const worker = async () => {
    while (next < repos.length) {
      const repo = repos[next++]!;
      const r = await git(exec, repo.dir, ['log', '--all', '--no-merges', `--author=${author}`, `--since=${since}`, `--until=${until}`, '--date=iso-strict', '--pretty=format:%h%x09%ad%x09%s']);
      if (!r.ok) continue;
      for (const line of r.stdout.split('\n')) {
        const [, at, ...subject] = line.split('\t');
        const ms = Date.parse(at ?? '');
        if (!subject.length || Number.isNaN(ms)) continue;
        const date = localDate(ms, tz);
        const entry = `${repo.name}: ${subject.join('\t').trim()}`;
        if (date === yesterday.date) lines.y.push(entry);
        else if (date === today.date) lines.t.push(entry);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, repos.length) }, worker));

  let prs: string[] = [];
  if (deps.gh && cfg.github.login) {
    const q = `is:pr author:${cfg.github.login} updated:>=${yesterday.date}`;
    prs = await deps.gh.rest('GET', `/search/issues?q=${encodeURIComponent(q)}&per_page=30`, Search)
      .then(r => r.items.map(i => `- ${i.title} (${i.state}) ${i.html_url}`))
      .catch(() => []);
  }

  const section = (label: string, d: Day, items: string[]) =>
    [`${label} - ${d.weekday} (${d.date}):`, ...(items.length ? items.sort() : ['(sem commits)'])].join('\n');
  const text = [section('Ontem', yesterday, lines.y), section('Hoje', today, lines.t), ...(prs.length ? [['PRs:', ...prs].join('\n')] : [])].join('\n\n');
  return deps.mask(text).text;
}
