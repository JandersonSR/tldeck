// Report routes against a temporary SQLite database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-report-routes-'));
process.env.AGENT_BOARD_DIR = path.join(tmp, 'sessions');

const H = { host: '127.0.0.1:9999' };
const W = { ...H, 'x-agent-board': '1', 'content-type': 'application/json' };
let app: FastifyInstance;
let close: () => Promise<void>;
let store: import('../store/store.js').DeckStore;

beforeAll(async () => {
  const { buildApp } = await import('../app.js');
  const { parseConfig } = await import('../config.js');
  const { DeckStore } = await import('../store/store.js');
  const config = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'data.db') });
  store = new DeckStore(config.mongo);
  await store.connect();
  app = await buildApp({ config, store, serveWeb: false });
  close = async () => { await app.close(); await store.close(); };
});
afterAll(async () => { await close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('report routes', () => {
  it('weekly JSON for the current week, even empty', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/report/weekly', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ deliveries: [], proposals: [], followups: [], incidents: { opened: [] } });
  });

  it('rejects a week that is not a Monday', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/report/weekly?week=2026-11-24', headers: H });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('Markdown in the requested language', async () => {
    const en = await app.inject({ method: 'GET', url: '/api/report/weekly.md?week=2026-11-23&lang=en', headers: H });
    expect(en.headers['content-type']).toMatch(/text\/markdown/);
    expect(en.body).toContain('# Weekly report');
    const pt = await app.inject({ method: 'GET', url: '/api/report/weekly.md?week=2026-11-23&lang=pt-BR', headers: H });
    expect(pt.body).toContain('# Relatório semanal');
  });

  it('adopt: 404 for an unknown proposal, then creates a kaizen decision from a stored one', async () => {
    const id = 'a'.repeat(40);
    const missing = await app.inject({ method: 'POST', url: `/api/report/kaizen/${id}/adopt`, headers: W, payload: { owner: 'Ana', decideBy: '2026-12-20' } });
    expect(missing.statusCode).toBe(404);

    const proposal = {
      id, kind: 'flow_bottleneck', key: 'review_queue', metric: 'flow:review_queue', baseline: 7_200_000, unit: 'ms', evidence: 4,
      vars: { status: 'review_queue', hours: 2, prs: 4 },
    };
    await store.collection('deck_reports').updateOne({ week: '2026-11-16' }, { $set: { week: '2026-11-16', generatedAt: new Date(), report: { week: '2026-11-16', proposals: [proposal] } } }, { upsert: true });

    const ok = await app.inject({ method: 'POST', url: `/api/report/kaizen/${id}/adopt`, headers: W, payload: { owner: 'Ana', decideBy: '2026-12-20' } });
    expect(ok.statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: '/api/decisions', headers: H });
    const items = (list.json() as { items: Array<{ source: string; status: string; origin?: { proposalId: string; baseline: number } }> }).items;
    expect(items.find(d => d.source === 'kaizen')).toMatchObject({ status: 'proposed', origin: { proposalId: id, baseline: 7_200_000 } });

    const again = await app.inject({ method: 'POST', url: `/api/report/kaizen/${id}/adopt`, headers: W, payload: { owner: 'Ana', decideBy: '2026-12-20' } });
    expect(again.statusCode).toBe(409);
  });

  it('adopt validates the body and requires the CSRF header', async () => {
    const id = 'b'.repeat(40);
    expect((await app.inject({ method: 'POST', url: `/api/report/kaizen/${id}/adopt`, headers: W, payload: { owner: '', decideBy: 'x' } })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await app.inject({ method: 'POST', url: `/api/report/kaizen/${id}/adopt`, headers: { ...H, 'content-type': 'application/json' }, payload: { owner: 'Ana', decideBy: '2026-12-20' } })).statusCode).toBe(403);
  });
});
