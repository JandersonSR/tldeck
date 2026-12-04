import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import type { GitHubClient } from '../sources/github.js';
import { DeckStore } from '../store/store.js';
import { MAX_REPOS, DepsService } from './service.js';

const log = { warn: () => undefined, error: () => undefined };
const mask = (s: string) => ({ text: s, total: 0 });

interface Plan { dependabot?: unknown[]; secrets?: unknown[]; dependabotStatus?: number; secretsStatus?: number }

function fakeGh(plans: Record<string, Plan>) {
  const calls: string[] = [];
  const gh = {
    rest: async (_m: string, path: string, schema: { parse(x: unknown): unknown }) => {
      calls.push(path);
      const repo = path.split('/').slice(2, 4).join('/');
      const p = plans[repo] ?? {};
      const isSecret = path.includes('secret-scanning');
      const status = isSecret ? p.secretsStatus : p.dependabotStatus;
      if (status) throw Object.assign(new Error(`GitHub ${status}`), { statusCode: 502, ghStatus: status });
      return schema.parse((isSecret ? p.secrets : p.dependabot) ?? []);
    },
    graphql: async (q: string, _v: unknown, schema: { parse(x: unknown): unknown }) => {
      const out: Record<string, unknown> = {};
      for (const m of q.matchAll(/\br(\d+): repository/g)) {
        out[`r${m[1]}`] = { pushedAt: '2026-11-30T00:00:00Z', latestRelease: { publishedAt: '2026-01-01T00:00:00Z' } };
        out[`d${m[1]}`] = { issueCount: 2, nodes: [{ createdAt: '2026-11-01T00:00:00Z' }] };
        out[`n${m[1]}`] = { issueCount: 0, nodes: [] };
      }
      return schema.parse(out);
    },
  } as unknown as GitHubClient;
  return { gh, calls };
}
async function store() {
  const s = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
  await s.connect();
  return s;
}
const mk = async (gh: GitHubClient | undefined, repos: string[], sent: string[] = []) => {
  const st = await store();
  const hub = { send: async (a: { kind: string; tag: string }) => { sent.push(`${a.kind}|${a.tag}`); return true; } };
  const svc = new DepsService(parseConfig({ STORAGE: 'sqlite' }), st, gh, hub, mask, log, { catalog: { repos: () => [] }, ci: { resolveRepos: async () => repos } });
  return { svc, st };
};
const alert = (n: number, sev = 'high') => Array.from({ length: n }, (_, i) => ({ number: i + 1, security_advisory: { severity: sev }, dependency: { package: { name: `p${i}`, ecosystem: 'npm' } } }));

describe('DepsService', () => {
  it('is not configured without GitHub', async () => {
    const { svc } = await mk(undefined, []);
    await svc.refresh();
    expect(svc.view().summary.configured).toBe(false);
  });

  it('403 and 404 become unavailable without throwing', async () => {
    const { gh } = fakeGh({ 'o/a': { dependabotStatus: 403, secretsStatus: 404 } });
    const { svc } = await mk(gh, ['o/a']);
    await svc.refresh();
    const r = svc.view().repos[0]!;
    expect(r.dependabot).toMatchObject({ state: 'unavailable', reason: 'no_permission_or_disabled' });
    expect(r.secrets).toMatchObject({ state: 'unavailable', reason: 'disabled_or_not_found' });
    expect(svc.view().summary.unavailable).toBe(1);
    expect(svc.view().errors).toEqual([]);
  });

  it('marks a full first page as truncated and fills freshness', async () => {
    const { gh } = fakeGh({ 'o/a': { dependabot: alert(100) } });
    const { svc } = await mk(gh, ['o/a']);
    await svc.refresh();
    const r = svc.view().repos[0]!;
    expect(r.dependabot.truncated).toBe(true);
    expect(r.dependabot.counts.high).toBe(100);
    expect(r.freshness.updatePrs).toBe(2);
    expect(r.freshness.daysSinceRelease).toBeGreaterThan(300);
    expect((await svc.attention()).map(a => a.kind)).toContain('deps_vulnerable');
  });

  it('never stores a secret value (schema drops it)', async () => {
    const { gh, calls } = fakeGh({ 'o/a': { secrets: [{ number: 1, created_at: '2026-11-01T00:00:00Z', secret: 'ghp_SUPERSECRET', secret_type: 'x' }] } });
    const { svc, st } = await mk(gh, ['o/a']);
    await svc.refresh();
    expect(calls.some(c => c.includes('hide_secret=true'))).toBe(true);
    const doc = await st.collection('deck_deps_health').findOne({ _id: 'o/a' } as never);
    expect(JSON.stringify(doc)).not.toContain('SUPERSECRET');
    expect(JSON.stringify(svc.view())).not.toContain('SUPERSECRET');
    expect(Object.keys((doc as unknown as { secrets: object }).secrets)).not.toContain('secret');
    expect(svc.view().repos[0]!.secrets.open).toBe(1);
  });

  it('limits to 20 repos', async () => {
    const repos = Array.from({ length: 30 }, (_, i) => `o/r${i}`);
    const { gh } = fakeGh({});
    const { svc } = await mk(gh, repos);
    await svc.refresh();
    expect(svc.view().repos).toHaveLength(MAX_REPOS);
  });

  it('alerts on secrets only when the count grows', async () => {
    const plans: Record<string, Plan> = { 'o/a': { secrets: [{ number: 1, created_at: '2026-11-01T00:00:00Z' }] } };
    const { gh } = fakeGh(plans);
    const sent: string[] = [];
    const { svc } = await mk(gh, ['o/a'], sent);
    await svc.refresh();
    await svc.refresh();
    expect(sent.filter(s => s.startsWith('secret_alert'))).toEqual(['secret_alert|secrets:o/a:1']);
    plans['o/a']!.secrets = [{ number: 1, created_at: '2026-11-01T00:00:00Z' }, { number: 2, created_at: '2026-11-02T00:00:00Z' }];
    await svc.refresh();
    expect(sent.filter(s => s.startsWith('secret_alert'))).toEqual(['secret_alert|secrets:o/a:1', 'secret_alert|secrets:o/a:2']);
  });
});
