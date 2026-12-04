import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import Fastify from 'fastify';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-slo-svc-'));
process.env.AGENT_BOARD_DIR = path.join(tmp, 'sessions');

const NOW = Date.parse('2030-06-30T12:00:00Z');
const file = path.join(tmp, 'slo.json');
const mask = (s: string) => ({ text: s, total: 0 });
const log = { warn: () => undefined, error: () => undefined };
let mods: { cfg: import('../config.js').Config; store: import('../store/store.js').DeckStore; SloService: typeof import('./service.js').SloService };
const sent: Array<{ kind: string; tag: string }> = [];
const hub = { send: async (a: { kind: string; tag: string }) => { sent.push(a); return true; } };

beforeAll(async () => {
  const { parseConfig } = await import('../config.js');
  const { DeckStore } = await import('../store/store.js');
  const { SloService } = await import('./service.js');
  fs.writeFileSync(file, JSON.stringify({ slos: [
    { id: 'api', name: 'API', objective: 99.9, source: { type: 'incidents', services: ['api'] } },
    { id: 'web', name: 'Web', objective: 99, source: { type: 'prometheus', errorRatio: 'e[$window]' } },
  ] }));
  const cfg = parseConfig({ AGENT_BOARD_DB: path.join(tmp, 'data.db'), SLO_FILE: file, PROMETHEUS_URL: 'http://prom.local:9090', PROMETHEUS_TOKEN: 'tok-SECRET' });
  const store = new DeckStore(cfg.mongo);
  await store.connect();
  await store.collection('deck_incidents').insertOne({
    title: 'Outage', severity: 'sev1', status: 'open', startedAt: new Date(NOW - 3_600_000), mitigatedAt: null, resolvedAt: null, services: ['api'],
    causeChanges: [], fixChanges: [], timeline: [], actions: [], postmortem: { status: 'pending' },
  } as never);
  mods = { cfg, store, SloService };
});

const fetcher = (calls: string[]) => async (url: string, init?: RequestInit) => {
  calls.push(`${url} ${(init?.headers as Record<string, string>).Authorization ?? ''}`);
  const hour = url.includes('%5B1h%5D');
  return new Response(JSON.stringify({ status: 'success', data: { result: [{ value: [1, hour ? '0.05' : '0.004'] }] } }), { status: 200 });
};

describe('SloService', () => {
  it('measures incidents and Prometheus with a fake fetcher, and raises attention and alerts', async () => {
    const calls: string[] = [];
    const svc = new mods.SloService(mods.cfg, mods.store, hub, mask, log, { fetcher: fetcher(calls), now: () => NOW });
    const s = await svc.summary();
    expect(s.configured).toBe(true);
    const api = s.items.find(i => i.id === 'api')!;
    expect(api.consumed).toBeGreaterThan(1); // 1h open incident against a 40 min budget
    expect(api.freeze).toBe(true);
    expect(api.incidents).toHaveLength(1);
    const web = s.items.find(i => i.id === 'web')!;
    expect(web.consumed).toBeCloseTo(0.4);
    expect(web.burnRate).toBeCloseTo(5);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('http://prom.local:9090/api/v1/query?query=e%5B28d%5D');
    expect(calls[0]).toContain('Bearer tok-SECRET');
    const att = await svc.attention();
    expect(att.map(a => a.kind).sort()).toEqual(['slo_burn', 'slo_exhausted']);
    expect(att.every(a => a.to === 'metrics')).toBe(true);
    expect(sent.map(a => a.tag).sort()).toEqual(['slo:api:2030-06-30', 'slo:web:2030-06-30']);
    expect(sent.every(a => a.kind === 'slo_burn')).toBe(true);
    expect(JSON.stringify(s)).not.toContain('tok-SECRET');
  });

  it('a failing query leaves that SLO unmeasured with a masked error, without the token', async () => {
    const f = async () => new Response('x', { status: 403 });
    const svc = new mods.SloService(mods.cfg, mods.store, hub, mask, log, { fetcher: f, now: () => NOW });
    const web = (await svc.summary()).items.find(i => i.id === 'web')!;
    expect(web.consumed).toBeNull();
    expect(web.error).toContain('prom.local:9090');
    expect(web.error).not.toContain('tok-SECRET');
    expect(await svc.attention()).toEqual([expect.objectContaining({ kind: 'slo_exhausted' })]);
  });

  it('not configured without SLO_FILE; invalid file gives a masked error', async () => {
    const off = new mods.SloService({ ...mods.cfg, slo: { ...mods.cfg.slo, file: undefined } }, mods.store, hub, mask, log);
    expect(await off.summary()).toMatchObject({ configured: false, items: [] });
    const bad = path.join(tmp, 'bad.json');
    fs.writeFileSync(bad, '{"slos": 1}');
    const svc = new mods.SloService({ ...mods.cfg, slo: { ...mods.cfg.slo, file: bad } }, mods.store, hub, mask, log);
    const s = await svc.summary();
    expect(s.configured).toBe(false);
    expect(s.error).toContain('SLO file');
    expect(await svc.attention()).toEqual([]);
  });
});

describe('GET /api/slo', () => {
  it('returns the summary', async () => {
    const { sloRoutes } = await import('../routes/slo.js');
    const app = Fastify();
    const svc = new mods.SloService(mods.cfg, mods.store, hub, mask, log, { fetcher: fetcher([]), now: () => NOW });
    await app.register(sloRoutes, { slo: svc });
    const res = await app.inject({ method: 'GET', url: '/api/slo' });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((i: { id: string }) => i.id)).toEqual(['api', 'web']);
    await app.close();
  });
});
