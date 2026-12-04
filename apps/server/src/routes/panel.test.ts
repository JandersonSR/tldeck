// Panel feed: only shared, non-archived issues with a deploy date; token required when configured.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-panel-'));
process.env.AGENT_BOARD_DIR = path.join(tmp, 'sessions');

const TOKEN = 'panel-test-token';
const H = { host: '127.0.0.1:9999' };
let app: FastifyInstance;
let close: () => Promise<void>;

beforeAll(async () => {
  const { buildApp } = await import('../app.js');
  const { parseConfig } = await import('../config.js');
  const { DeckStore } = await import('../store/store.js');
  const { PrsRepo } = await import('../store/prs-repo.js');
  const config = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'data.db'), PANEL_READ_TOKEN: TOKEN });
  const store = new DeckStore(config.mongo);
  await store.connect();
  const repo = new PrsRepo(store);
  const now = new Date();
  const add = async (n: number, date?: string) => {
    await repo.upsertGroup({
      key: `https://github.com/acme/api/issues/${n}`, title: `Issue ${n}`, owner: 'Ana', ...(date ? { projectDeployDate: date } : {}),
      prs: [{ url: `https://github.com/acme/api/pull/${n}`, title: `PR ${n}`, owner: 'Ana', author: 'ana', status: 'review_queue', state: 'open', repo: 'acme/api', base: 'main' }],
    }, now);
    const doc = (await repo.list({ includeOldMerged: true })).find(d => d.key.endsWith(`/${n}`))!;
    return String(doc._id);
  };
  const shared = await add(1, '2030-01-01');
  const noDate = await add(2);
  const archived = await add(3, '2030-01-02');
  await add(4, '2030-01-03'); // not shared
  await repo.setPanelShared(shared, true);
  await repo.setPanelShared(noDate, true);
  await repo.setPanelShared(archived, true);
  await repo.archive(archived, true);
  app = await buildApp({ config, store, serveWeb: false });
  close = async () => { await app.close(); await store.close(); };
});
afterAll(async () => { await close(); });

describe('GET /api/panel/issues', () => {
  it('401 without or with the wrong token', async () => {
    const a = await app.inject({ method: 'GET', url: '/api/panel/issues', headers: H });
    expect(a.statusCode).toBe(401);
    expect(a.json()).toEqual({ error: 'invalid panel token' });
    const b = await app.inject({ method: 'GET', url: '/api/panel/issues', headers: { ...H, 'x-panel-token': 'nope' } });
    expect(b.statusCode).toBe(401);
  });

  it('200 with the token: only shared, non-archived issues with a date', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/panel/issues', headers: { ...H, 'x-panel-token': TOKEN } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const body = r.json();
    expect(body.generatedAt).toBeTruthy();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      title: 'Issue 1', deployDate: '2030-01-01', owner: 'Ana',
      prs: [{ url: 'https://github.com/acme/api/pull/1', author: 'ana', repo: 'acme/api', base: 'main', state: 'open' }],
    });
  });

  it('does not expose internal fields', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/panel/issues', headers: { ...H, 'x-panel-token': TOKEN } });
    const item = r.json().items[0];
    for (const k of ['statusHistory', 'statusStats', 'legacyId', 'archived', 'panelShared']) expect(item).not.toHaveProperty(k);
    for (const k of ['statusHistory', 'statusStats', 'derivedStatus', 'statusOverride']) expect(item.prs[0]).not.toHaveProperty(k);
  });

  it('403 for an external Host', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/panel/issues', headers: { host: 'evil.example.com', 'x-panel-token': TOKEN } });
    expect(r.statusCode).toBe(403);
  });
});
