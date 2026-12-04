// Trace routes: validation and the issue -> PR -> incident -> decision chain over a temporary SQLite store.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-trace-routes-'));
process.env.AGENT_BOARD_DIR = path.join(tmp, 'sessions');

const H = { host: '127.0.0.1:9999' };
const PR_URL = 'https://github.com/org/api/pull/42';
const ISSUE = 'https://github.com/org/board/issues/7';
let app: FastifyInstance;
let close: () => Promise<void>;
let incidentId = '';

beforeAll(async () => {
  const { buildApp } = await import('../app.js');
  const { parseConfig } = await import('../config.js');
  const { DeckStore } = await import('../store/store.js');
  const config = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'data.db') });
  const store = new DeckStore(config.mongo);
  await store.connect();
  const now = new Date();
  const merged = new Date(now.getTime() - 3 * 3_600_000);
  await store.collection('deck_prs').insertOne({
    key: ISSUE, title: 'Add export', reference: 'ISSUE-7', owner: 'x', status: 'production', deployDate: merged.toISOString().slice(0, 10),
    prs: [{ url: PR_URL, title: 'Export endpoint', owner: 'x', status: 'production', state: 'merged', repo: 'api', base: 'production-api', mergedAt: merged }],
    source: 'auto', createdAt: new Date(merged.getTime() - 86_400_000), updatedAt: now,
  } as never);
  await store.collection('deck_events').insertOne({ key: 'deploy:1', kind: 'deploy', provider: 'x', at: merged.toISOString(), title: 'Deploy v9 of api', deploy: { version: 'v9', status: 'succeeded' } } as never);
  const inc = await store.collection('deck_incidents').insertOne({
    title: 'Export timeouts', severity: 'sev2', status: 'resolved', startedAt: now, services: ['api'], causeChanges: [PR_URL], fixChanges: [],
    timeline: [], actions: [{ id: 'a', text: 'Add timeout test', done: false }], postmortem: { status: 'done', lessons: 'Load test exports' },
    createdAt: now, updatedAt: now,
  } as never);
  incidentId = String(inc.insertedId);
  await store.collection('deck_decisions').insertOne({
    title: 'Paginate exports', kind: 'design_doc', status: 'proposed', source: 'manual', links: [PR_URL], createdAt: now, updatedAt: now,
  } as never);
  await store.collection('deck_pr_risk').insertOne({ url: PR_URL, repo: 'org/api', files: ['src/export/a.ts', 'src/export/b.ts', 'README.md'], score: 5, computedAt: now } as never);
  app = await buildApp({ config, store, serveWeb: false });
  close = async () => { await app.close(); await store.close(); };
});
afterAll(async () => { await close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('trace routes', () => {
  it('400 on invalid queries and ids', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/trace/issue', headers: H })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/trace/incident/nope', headers: H })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/trace/areas?days=1', headers: H })).statusCode).toBe(400);
  });

  it('unknown issue is found=false; unknown incident is 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/trace/issue?ref=nothing', headers: H })).json()).toMatchObject({ found: false, prs: [], timeline: [] });
    expect((await app.inject({ method: 'GET', url: '/api/trace/incident/aaaaaaaaaaaaaaaaaaaaaaaa', headers: H })).statusCode).toBe(404);
  });

  it('chains issue -> PR -> deploy -> incident -> decision', async () => {
    for (const ref of [ISSUE, 'ISSUE-7', PR_URL]) {
      const r = (await app.inject({ method: 'GET', url: `/api/trace/issue?ref=${encodeURIComponent(ref)}`, headers: H })).json() as {
        found: boolean; prs: Array<{ url: string }>; deploys: unknown[]; incidents: Array<{ title: string; lessons?: string }>; decisions: Array<{ title: string }>; timeline: Array<{ kind: string }>;
      };
      expect(r.found).toBe(true);
      expect(r.prs.map(p => p.url)).toEqual([PR_URL]);
      expect(r.deploys).toHaveLength(1);
      expect(r.incidents[0]).toMatchObject({ title: 'Export timeouts', lessons: 'Load test exports' });
      expect(r.decisions.map(d => d.title)).toEqual(['Paginate exports']);
      expect(r.timeline.map(e => e.kind)).toEqual(expect.arrayContaining(['issue', 'pr', 'deploy', 'incident', 'lesson', 'action', 'decision']));
    }
  });

  it('incident: confirmed cause, suspects and decisions', async () => {
    const r = (await app.inject({ method: 'GET', url: `/api/trace/incident/${incidentId}`, headers: H })).json() as {
      suspects: Array<{ url: string; confirmed: boolean; reason: string }>; causes: Array<{ url: string; known: boolean }>; decisions: unknown[];
    };
    expect(r.suspects).toEqual([expect.objectContaining({ url: PR_URL, confirmed: true, reason: 'production_base' })]);
    expect(r.causes).toEqual([expect.objectContaining({ url: PR_URL, known: true })]);
    expect(r.decisions).toHaveLength(1);
  });

  it('areas group causes by repo and first-level directory', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/trace/areas?days=30', headers: H })).json() as { items: Array<{ repo: string; area: string | null; incidents: number }> };
    expect(r.items).toEqual([expect.objectContaining({ repo: 'org/api', area: 'src', incidents: 1 })]);
    const none = (await app.inject({ method: 'GET', url: '/api/trace/areas?repo=org/web', headers: H })).json() as { items: unknown[] };
    expect(none.items).toEqual([]);
  });
});
