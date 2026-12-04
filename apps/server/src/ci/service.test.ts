import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import type { GitHubClient } from '../sources/github.js';
import { DeckStore } from '../store/store.js';
import { CiService } from './service.js';

const log = { warn: () => undefined, error: () => undefined };
const mask = (s: string) => ({ text: s, total: 0 });
const hub = { send: async () => true };

const mkRun = (id: number, wf: number, conclusion: string, attempt = 1) => ({
  id, name: `wf${wf}`, workflow_id: wf, status: 'completed', conclusion, run_attempt: attempt,
  created_at: '2026-11-01T10:00:00Z', run_started_at: '2026-11-01T10:00:05Z', updated_at: '2026-11-01T10:01:05Z', head_branch: 'main',
});

function fakeGh(pages: Record<string, unknown[][]>) {
  const calls: string[] = [];
  const gh = { rest: async (_m: string, path: string, schema: { parse(x: unknown): unknown }) => {
    calls.push(path);
    const repo = path.split('/').slice(2, 4).join('/');
    const page = Number(/&page=(\d+)/.exec(path)![1]);
    return schema.parse({ workflow_runs: pages[repo]?.[page - 1] ?? [] });
  } } as unknown as GitHubClient;
  return { gh, calls };
}
async function store() {
  const s = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
  await s.connect();
  return s;
}

describe('CiService', () => {
  it('is not configured without GitHub', async () => {
    const svc = new CiService(parseConfig({ STORAGE: 'sqlite' }), await store(), undefined, hub, mask, log);
    await svc.refresh();
    expect((await svc.summary()).configured).toBe(false);
  });

  it('paginates up to 3 pages and flags failing and flaky workflows', async () => {
    const full = Array.from({ length: 100 }, (_, i) => mkRun(i + 1, 1, i < 30 ? 'failure' : 'success', i === 99 ? 2 : 1));
    const { gh, calls } = fakeGh({ 'o/a': [full, full, [mkRun(1000, 1, 'success', 2), mkRun(1001, 1, 'success', 2)], full] });
    const svc = new CiService(parseConfig({ STORAGE: 'sqlite', CI_REPOS: 'o/a', CI_FAIL_RATE_WARN: '20', CI_FLAKY_WARN: '3' }), await store(), gh, hub, mask, log);
    await svc.refresh();
    expect(calls).toHaveLength(3);
    const att = await svc.attention();
    expect(att.map(a => a.kind).sort()).toEqual(['ci_failing', 'ci_flaky']);
    const s = await svc.summary();
    expect(s.configured).toBe(true);
    expect(s.workflows).toBe(1);
    expect(s.worst[0]).toMatchObject({ repo: 'o/a', workflow: 'wf1' });
  });

  it('limits to 20 repos', async () => {
    const repos = Array.from({ length: 25 }, (_, i) => `o/r${String(i).padStart(2, '0')}`);
    const { gh, calls } = fakeGh({});
    const svc = new CiService(parseConfig({ STORAGE: 'sqlite', CI_REPOS: repos.join(',') }), await store(), gh, hub, mask, log);
    await svc.refresh();
    expect(calls).toHaveLength(20);
  });

  it('derives repos from tracked PRs when CI_REPOS is empty', async () => {
    const st = await store();
    await st.collection('deck_prs').insertOne({ key: 'k', updatedAt: new Date(), prs: [{ url: 'https://github.com/o/x/pull/1' }, { url: 'https://github.com/o/y/pull/2' }] });
    const { gh, calls } = fakeGh({});
    const svc = new CiService(parseConfig({ STORAGE: 'sqlite' }), st, gh, hub, mask, log);
    await svc.refresh();
    expect(calls.map(c => c.split('/')[3]).sort()).toEqual(['x', 'y']);
  });
});
