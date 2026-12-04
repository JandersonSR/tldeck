import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { DeckStore } from '../store/store.js';
import { TraceService } from '../trace/service.js';
import { CatalogService } from './service.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-svc-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const log = { warn: () => undefined, error: () => undefined };
const mask = (s: string) => ({ text: s, total: 0 });
const svc = (over: Record<string, unknown> = {}) => ({ id: 'api', name: 'API', repos: ['org/api'], owner: { team: 'platform' }, ...over });
let n = 0;
function write(content: unknown): string {
  const f = path.join(dir, `c${n++}.json`);
  fs.writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content));
  return f;
}
const cfgFor = (file: string | undefined, extra: Record<string, string> = {}) =>
  parseConfig({ STORAGE: 'sqlite', ...(file ? { CATALOG_FILE: file } : {}), ...extra });

describe('CatalogService', () => {
  it('is not configured without a file and keeps the env mapping', async () => {
    const c = new CatalogService(cfgFor(undefined, { TRACE_SERVICE_REPOS: 'api=org/api' }), mask, log);
    expect(c.summary()).toEqual({ configured: false, services: 0, repos: 0, warnings: [] });
    expect(c.serviceRepos()).toEqual([{ service: 'api', repos: ['org/api'] }]);
    expect(c.lookup('api')).toBeUndefined();
    expect(c.repos()).toEqual([]);
    expect(await c.attention()).toEqual([]);
  });

  it('reloads when the mtime changes, at most every 30 s', () => {
    const f = write({ services: [svc()] });
    let clock = 1_000_000;
    const c = new CatalogService(cfgFor(f), mask, log, () => clock);
    expect(c.summary()).toMatchObject({ configured: true, services: 1 });

    fs.writeFileSync(f, JSON.stringify({ services: [svc(), svc({ id: 'web', name: 'Web', repos: ['org/web'] })] }));
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(f, future, future);

    clock += 10_000; // inside the 30 s window: cached
    expect(c.summary().services).toBe(1);
    clock += 25_000; // past the window: mtime differs, reloads
    expect(c.summary()).toMatchObject({ services: 2, repos: 2 });
  });

  it('resolves id and alias without case sensitivity', () => {
    const c = new CatalogService(cfgFor(write({ services: [svc({ aliases: ['Backend'] })] })), mask, log);
    expect(c.lookup('API')?.id).toBe('api');
    expect(c.lookup('backend')?.id).toBe('api');
    expect(c.lookup('nope')).toBeUndefined();
  });

  it('unions the catalog with TRACE_SERVICE_REPOS', () => {
    const c = new CatalogService(cfgFor(write({ services: [svc({ aliases: ['backend'] })] }), { TRACE_SERVICE_REPOS: 'backend=org/extra;other=org/o' }), mask, log);
    const map = c.serviceRepos();
    expect(map.find(m => m.service === 'api')?.repos.sort()).toEqual(['org/api', 'org/extra']);
    expect(map.find(m => m.service === 'other')?.repos).toEqual(['org/o']);
  });

  it('reports an invalid file as an attention item without leaking content', async () => {
    const c = new CatalogService(cfgFor(write({ services: [svc({ secretKey: 'hunter2' })] })), mask, log);
    const s = c.summary();
    expect(s.configured).toBe(true);
    expect(s.error).toBeTruthy();
    expect(s.error).not.toContain('hunter2');
    const att = await c.attention();
    expect(att).toHaveLength(1);
    expect(att[0]).toMatchObject({ kind: 'catalog_invalid', tone: 'warning', to: 'catalog' });
  });

  it('reports an unreadable file', async () => {
    const c = new CatalogService(cfgFor(path.join(dir, 'missing.json')), mask, log);
    expect(c.summary().error).toBe('catalog file is not readable');
    expect(await c.attention()).toHaveLength(1);
  });

  it('feeds TraceService: suspectPrs filter by the catalog repos', async () => {
    const store = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
    await store.connect();
    const started = new Date('2026-11-01T12:00:00Z');
    const merged = new Date('2026-11-01T11:00:00Z');
    const pr = (repo: string) => ({ url: `https://github.com/${repo}/pull/1`, title: `change in ${repo}`, state: 'merged', mergedAt: merged, base: 'main' });
    await store.collection('deck_prs').insertOne({ key: 'K-1', title: 'issue', status: 'done', archived: false, prs: [pr('org/api'), pr('org/other')] } as never);
    const inc = await store.collection('deck_incidents').insertOne({
      title: 'outage', severity: 'sev2', status: 'resolved', startedAt: started, services: ['api'], timeline: [], actions: [], postmortem: { status: 'pending' },
    } as never);
    const id = String(inc.insertedId);

    const catalog = new CatalogService(cfgFor(write({ services: [svc()] })), mask, log);
    const scoped = await new TraceService(cfgFor(undefined), store, catalog).incident(id);
    expect(scoped.suspects.map(s => s.repo)).toEqual(['org/api']);

    const unscoped = await new TraceService(cfgFor(undefined), store).incident(id);
    expect(unscoped.suspects.map(s => s.repo).sort()).toEqual(['org/api', 'org/other']);
  });
});
