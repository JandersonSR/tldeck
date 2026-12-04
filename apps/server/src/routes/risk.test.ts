import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrRiskDoc } from '../insights/contracts.js';
import type { RiskService } from '../risk/service.js';
import type { DeckStore } from '../store/store.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-risk-'));
let app: FastifyInstance;
let store: DeckStore;
let risk: RiskService;

const doc = (n: number, extra: Partial<PrRiskDoc> & { open?: boolean } = {}) => ({
  url: `https://github.com/acme/api/pull/${n}`, repo: 'acme/api', number: n, title: `PR ${n}`, headSha: 'a'.repeat(40), base: 'main',
  files: ['a.ts'], additions: 1, deletions: 1, changedFiles: 1, score: n, level: n >= 6 ? 'high' : 'low', route: n >= 6 ? 'owner' : 'peer_ai',
  factors: [], computedAt: new Date(), mergedAt: null, ...extra,
});

beforeAll(async () => {
  const { parseConfig } = await import('../config.js');
  const { DeckStore: Store } = await import('../store/store.js');
  const { RiskService: Service } = await import('../risk/service.js');
  const { riskRoutes } = await import('./risk.js');
  const config = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'data.db') });
  store = new Store(config.mongo);
  await store.connect();
  risk = new Service(config, store, { reviews: [] } as never, {} as never, s => ({ text: s, total: 0 }), { warn() {}, error() {} });
  await store.collection('deck_pr_risk').insertMany([
    doc(1), doc(2, { score: 7, level: 'high', route: 'owner' }), doc(3, { mergedAt: new Date() }), doc(4, { open: false }),
  ] as never);
  app = Fastify();
  await app.register(riskRoutes, { risk, store });
});

afterAll(async () => { await app.close(); });

describe('risk routes', () => {
  it('GET /api/risk lists only open PRs, riskiest first, without internals', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/risk' });
    const items = (res.json() as { items: Array<Record<string, unknown>> }).items;
    expect(items.map(i => i.number)).toEqual([2, 1]);
    expect(items[0]).not.toHaveProperty('_id');
    expect(items[0]).not.toHaveProperty('open');
  });

  it('GET /api/risk/pr returns the doc or 404', async () => {
    const ok = await app.inject({ method: 'GET', url: `/api/risk/pr?url=${encodeURIComponent('https://github.com/acme/api/pull/2')}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ number: 2, level: 'high' });
    const miss = await app.inject({ method: 'GET', url: `/api/risk/pr?url=${encodeURIComponent('https://github.com/acme/api/pull/99')}` });
    expect(miss.statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/risk/pr' })).statusCode).toBe(400);
  });

  it('attention lists open high-risk PRs only', async () => {
    const items = await risk.attention();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'risk_owner_review', url: 'https://github.com/acme/api/pull/2' });
  });
});
