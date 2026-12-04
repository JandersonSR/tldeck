// Learning routes against a temporary SQLite database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-learning-routes-'));
process.env.AGENT_BOARD_DIR = path.join(tmp, 'sessions');

const H = { host: '127.0.0.1:9999' };
let app: FastifyInstance;
let close: () => Promise<void>;
let store: import('../store/store.js').DeckStore;

beforeAll(async () => {
  const { buildApp } = await import('../app.js');
  const { parseConfig } = await import('../config.js');
  const { DeckStore } = await import('../store/store.js');
  const config = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'data.db'), LEARNING_MIN_EVIDENCE: '2' });
  store = new DeckStore(config.mongo);
  await store.connect();
  app = await buildApp({ config, store, serveWeb: false });
  close = async () => { await app.close(); await store.close(); };
});
afterAll(async () => { await close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('learning routes', () => {
  it('is empty without data', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/learning', headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ windowDays: 90, themes: [] });
  });

  it('rejects days out of range', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/learning?days=3', headers: H });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('groups accepted findings and incidents by theme, without people', async () => {
    const now = new Date();
    await store.collection('deck_runs').insertOne({
      kind: 'review', startedAt: now, author: 'someone',
      result: { review: { findings: [{ severity: 'high', title: 'Missing tests for parser' }, { severity: 'low', title: 'Missing tests for lexer' }] } },
      findingDecisions: ['accepted', 'accepted'],
    } as never);
    await store.collection('deck_incidents').insertOne({
      title: 'Alert never fired', severity: 'sev3', status: 'resolved', startedAt: now, timeline: [], actions: [],
      postmortem: { status: 'done', lessons: 'Add monitoring.\nReview alert rules.' }, owner: 'someone',
    } as never);
    const r = await app.inject({ method: 'GET', url: '/api/learning?days=30', headers: H });
    const body = r.json() as { themes: Array<{ theme: string; evidence: { findings: number; incidents: number; lessons: number } }> };
    expect(body.themes.map(t => t.theme).sort()).toEqual(['observability', 'tests']);
    expect(body.themes.find(t => t.theme === 'tests')?.evidence.findings).toBe(2);
    expect(JSON.stringify(body)).not.toMatch(/author|owner|login|person|someone/i);
  });
});
