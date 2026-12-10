import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExecResult } from '../util/exec.js';
import { collectDailyEvidence, confidenceFrom, dailyWindow, stripPrefix } from './daily.js';

const ms = (iso: string) => Date.parse(iso);

describe('dailyWindow', () => {
  it('on a Monday, yesterday is Friday', () => {
    const w = dailyWindow(ms('2026-11-16T15:00:00Z'), 0); // Monday
    expect(w.today).toMatchObject({ date: '2026-11-16', weekday: 'segunda-feira', sinceMs: ms('2026-11-16T00:00:00Z'), untilMs: ms('2026-11-16T15:00:00Z') });
    expect(w.yesterday).toMatchObject({ date: '2026-11-13', weekday: 'sexta-feira', sinceMs: ms('2026-11-13T00:00:00Z'), untilMs: ms('2026-11-14T00:00:00Z') });
  });

  it('a holiday on Monday: on Tuesday yesterday is Friday', () => {
    const w = dailyWindow(ms('2026-11-17T15:00:00Z'), 0, new Set(['2026-11-16']));
    expect(w.today.weekday).toBe('terça-feira');
    expect(w.yesterday).toMatchObject({ date: '2026-11-13', weekday: 'sexta-feira' });
    expect(dailyWindow(ms('2026-11-17T15:00:00Z'), 0).yesterday.date).toBe('2026-11-16');
  });

  it('Portuguese weekday names through the week', () => {
    const names = [17, 18, 19, 20, 21, 22, 23].map(d => dailyWindow(ms(`2026-11-${d}T12:00:00Z`), 0).today.weekday);
    expect(names).toEqual(['terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo', 'segunda-feira']);
  });

  it('time zone -180: the local day starts at 03:00Z', () => {
    const w = dailyWindow(ms('2026-11-17T02:00:00Z'), -180); // still Monday 23:00 local
    expect(w.today).toMatchObject({ date: '2026-11-16', weekday: 'segunda-feira', sinceMs: ms('2026-11-16T03:00:00Z') });
    expect(w.yesterday).toMatchObject({ date: '2026-11-13', sinceMs: ms('2026-11-13T03:00:00Z'), untilMs: ms('2026-11-14T03:00:00Z') });
  });
});

describe('confidenceFrom and stripPrefix', () => {
  it('reads the confidence the owner gave', () => {
    expect(confidenceFrom('daily confiança 4')).toBe(4);
    expect(confidenceFrom('Confianca: 5/5')).toBe(5);
    expect(confidenceFrom('confiança=2')).toBe(2);
    expect(confidenceFrom('confiança 9')).toBeUndefined();
    expect(confidenceFrom('daily')).toBeUndefined();
  });

  it('drops the prefix word only when it is one of the prefixes', () => {
    expect(stripPrefix('daily confiança 4', ['daily'])).toBe('confiança 4');
    expect(stripPrefix('Digest\nA\nB', ['digest'])).toBe('A\nB');
    expect(stripPrefix('daily', ['daily'])).toBe('');
    expect(stripPrefix('  outra coisa ', ['daily'])).toBe('outra coisa');
  });
});

describe('collectDailyEvidence', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-'));
  for (const n of ['api', 'web']) fs.mkdirSync(path.join(root, n, '.git'), { recursive: true });
  const cfg = (author?: string) => ({
    daily: { gitAuthor: author }, paths: { repos: [], reposRoot: root }, github: { login: undefined }, team: { tzOffsetMin: 0, holidays: new Set<string>() },
  }) as never;
  const ok = (stdout: string): ExecResult => ({ ok: true, stdout, stderr: '', code: 0 });
  const NOW = ms('2026-11-16T15:00:00Z'); // Monday

  it('without an author it fails asking for DAILY_GIT_AUTHOR', async () => {
    const exec = async () => ok('');
    await expect(collectDailyEvidence(cfg(), { exec, now: NOW, mask: s => ({ text: s }) })).rejects.toThrow('set DAILY_GIT_AUTHOR');
  });

  it('falls back to the global git email', async () => {
    const seen: string[][] = [];
    const exec = async (_c: string, args: string[]) => { seen.push(args); return ok(args[0] === 'config' ? 'me@example.com\n' : ''); };
    await collectDailyEvidence(cfg(), { exec, now: NOW, mask: s => ({ text: s }) });
    expect(seen.find(a => a[0] === 'log')).toContain('--author=me@example.com');
  });

  it('splits yesterday (Friday) and today by the commit date, per repo, masked', async () => {
    const calls: Array<{ args: string[]; cwd?: string | undefined; shell?: boolean | undefined }> = [];
    const exec = async (_c: string, args: string[], o?: { cwd?: string; shell?: boolean }) => {
      calls.push({ args, cwd: o?.cwd, shell: o?.shell });
      return ok(o?.cwd?.endsWith('api')
        ? 'a1\t2026-11-13T10:00:00+00:00\tfix rounding\na2\t2026-11-16T09:00:00+00:00\tadd endpoint SECRET\na3\t2026-11-14T09:00:00+00:00\tweekend commit'
        : 'b1\t2026-11-13T18:00:00+00:00\tbump deps');
    };
    const out = await collectDailyEvidence(cfg('me@example.com'), { exec, now: NOW, mask: s => ({ text: s.replace('SECRET', '***') }) });
    expect(out).toBe([
      'Ontem - sexta-feira (2026-11-13):', 'api: fix rounding', 'web: bump deps', '',
      'Hoje - segunda-feira (2026-11-16):', 'api: add endpoint ***',
    ].join('\n'));
    const log = calls.find(c => c.args[0] === 'log')!;
    expect(log.shell).toBe(false);
    expect(log.args).toEqual(expect.arrayContaining(['--all', '--no-merges', '--since=2026-11-13T00:00:00.000Z', '--until=2026-11-16T15:00:00.000Z']));
  });

  it('lists the owner PRs when GitHub is available and ignores a failure', async () => {
    const exec = async () => ok('');
    const withLogin = { ...(cfg('me@example.com') as object), github: { login: 'me' } } as never;
    const gh = { rest: async (_m: string, p: string) => { expect(p).toContain('author%3Ame'); return { items: [{ title: 'Add x', html_url: 'https://github.com/o/r/pull/1', state: 'open' }] }; } };
    const out = await collectDailyEvidence(withLogin, { exec, gh: gh as never, now: NOW, mask: s => ({ text: s }) });
    expect(out).toContain('PRs:\n- Add x (open) https://github.com/o/r/pull/1');
    const bad = { rest: async () => { throw new Error('boom'); } };
    expect(await collectDailyEvidence(withLogin, { exec, gh: bad as never, now: NOW, mask: s => ({ text: s }) })).not.toContain('PRs:');
  });
});
