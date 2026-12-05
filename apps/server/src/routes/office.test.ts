// Office routes: guard, validation and the empty (disabled) state. Run logic lives in office/service.test.ts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-office-routes-'));
process.env.AGENT_BOARD_DIR = path.join(tmp, 'sessions');

const H = { host: '127.0.0.1:9999' };
const W = { ...H, 'x-agent-board': '1', 'content-type': 'application/json' };
let app: FastifyInstance;
let close: () => Promise<void>;

beforeAll(async () => {
  const { buildApp } = await import('../app.js');
  const { parseConfig } = await import('../config.js');
  const { DeckStore } = await import('../store/store.js');
  const config = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'data.db') });
  const store = new DeckStore(config.mongo);
  await store.connect();
  app = await buildApp({ config, store, serveWeb: false });
  close = async () => { await app.close(); await store.close(); };
});
afterAll(async () => { await close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('office routes', () => {
  it('without config: disabled, no agents', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/office/agents', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ enabled: false, state: 'off', agents: [], errors: [] });
    expect((await app.inject({ method: 'GET', url: '/api/office/status', headers: H })).json()).toMatchObject({ enabled: false, state: 'off' });
    expect((await app.inject({ method: 'GET', url: '/api/office/ledger', headers: H })).json()).toEqual({ items: [] });
    expect((await app.inject({ method: 'GET', url: '/api/office/needs-you', headers: H })).json()).toEqual({ items: [] });
  });

  it('queue: zeros and no pause while the office is off', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/office/queue', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ counts: { queued: 0, running: 0, answered: 0, andon: 0, failed: 0, refused: 0 }, running: [], pausedAll: false, concurrency: 1 });
  });

  it('403 on pause-all without X-Agent-Board', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/office/pause-all', headers: { ...H, 'content-type': 'application/json' }, payload: { paused: true } })).statusCode).toBe(403);
  });

  it('403 on POST without X-Agent-Board', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/office/agents/nina/pause', headers: { ...H, 'content-type': 'application/json' }, payload: { paused: true } });
    expect(r.statusCode).toBe(403);
  });

  it('400 on invalid bodies and queries', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/office/agents/nina/pause', headers: W, payload: { paused: 'yes' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/office/needs-you/abc/resolve', headers: W, payload: { resolution: 'maybe' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/office/ledger?limit=0', headers: H })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/office/needs-you?status=all', headers: H })).statusCode).toBe(400);
  });

  it('404 for an unknown agent and for an item that is not open', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/office/agents/ghost/pause', headers: W, payload: { paused: true } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/office/needs-you/abc/resolve', headers: W, payload: { resolution: 'done' } })).statusCode).toBe(404);
  });
});
