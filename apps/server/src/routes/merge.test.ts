import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-merge-routes-'));
process.env.AGENT_BOARD_DIR = path.join(tmp, 'sessions');
const HOST = '127.0.0.1:9999';
const body = { url: 'https://github.com/o/r/pull/1', sha: 'a'.repeat(40), method: 'squash', token: 'x'.repeat(30) };
const closers: Array<() => Promise<void>> = [];
let n = 0;

async function boot(env: Record<string, string>): Promise<FastifyInstance> {
  const { buildApp } = await import('../app.js');
  const { parseConfig } = await import('../config.js');
  const { DeckStore } = await import('../store/store.js');
  const config = parseConfig({ AGENT_BOARD_DB: path.join(tmp, `${++n}.db`), ...env });
  const store = new DeckStore(config.mongo);
  await store.connect();
  const app = await buildApp({ config, store, serveWeb: false });
  closers.push(async () => { await app.close(); await store.close(); });
  return app;
}
afterAll(async () => { for (const c of closers) await c(); fs.rmSync(tmp, { recursive: true, force: true }); });

const headers = (origin?: string) => ({ host: HOST, 'x-agent-board': '1', 'content-type': 'application/json', ...(origin ? { origin } : {}) });
const post = (app: FastifyInstance, origin?: string, payload: unknown = body) =>
  app.inject({ method: 'POST', url: '/api/merge', payload: payload as never, headers: headers(origin) });

describe('merge routes', { timeout: 30_000 }, () => {
  it('POST without Origin is 403 even when enabled', async () => {
    const app = await boot({ MERGE_AUTHORIZE: 'on' });
    expect((await post(app)).statusCode).toBe(403);
  });
  it('POST with a foreign Origin is 403', async () => {
    const app = await boot({ MERGE_AUTHORIZE: 'on' });
    expect((await post(app, 'http://evil.example')).statusCode).toBe(403);
  });
  it('MERGE_AUTHORIZE off: 403 with a local Origin', async () => {
    const app = await boot({});
    expect((await post(app, 'http://127.0.0.1:9999')).statusCode).toBe(403);
  });
  it('invalid body is 400; candidates is empty when off', async () => {
    const app = await boot({});
    expect((await post(app, 'http://127.0.0.1:9999', { ...body, sha: 'zz' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/merge/candidates', headers: { host: HOST } })).json()).toEqual({ items: [] });
  });
});
