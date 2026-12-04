import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { CatalogService } from '../catalog/service.js';
import { parseConfig } from '../config.js';
import { catalogRoutes } from './catalog.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-routes-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const log = { warn: () => undefined, error: () => undefined };
const mask = (s: string) => ({ text: s, total: 0 });
const CATALOG = {
  services: [
    { id: 'api', name: 'API', repos: ['org/api'], owner: { team: 'platform' }, tier: 1, aliases: ['backend'], slos: ['api-availability'] },
    { id: 'web', name: 'Web', repos: ['org/web'], owner: { team: 'frontend', role: 'on-call' }, runbook: 'https://runbooks.example.com/web', dependsOn: ['api'] },
  ],
};

async function app(content?: unknown) {
  const env: Record<string, string> = { STORAGE: 'sqlite' };
  if (content !== undefined) {
    const f = path.join(dir, `c-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(f, JSON.stringify(content));
    env.CATALOG_FILE = f;
  }
  const a = Fastify();
  await a.register(catalogRoutes, { catalog: new CatalogService(parseConfig(env), mask, log) });
  return a;
}

describe('catalog routes', () => {
  it('GET /api/catalog is unconfigured without a file', async () => {
    const a = await app();
    expect((await a.inject({ method: 'GET', url: '/api/catalog' })).json()).toEqual({ summary: { configured: false, services: 0, repos: 0, warnings: [] }, services: [] });
    await a.close();
  });

  it('GET /api/catalog lists services and summary', async () => {
    const a = await app(CATALOG);
    const j = (await a.inject({ method: 'GET', url: '/api/catalog' })).json() as { summary: { configured: boolean; services: number; repos: number }; services: Array<{ id: string }> };
    expect(j.summary).toMatchObject({ configured: true, services: 2, repos: 2 });
    expect(j.services.map(s => s.id)).toEqual(['api', 'web']);
    await a.close();
  });

  it('GET /api/catalog/service/:id returns dependents and slo ids, resolves aliases, 404 otherwise', async () => {
    const a = await app(CATALOG);
    const ok = (await a.inject({ method: 'GET', url: '/api/catalog/service/backend' })).json() as { service: { id: string }; dependents: Array<{ id: string }>; slos: string[] };
    expect(ok.service.id).toBe('api');
    expect(ok.dependents).toEqual([{ id: 'web', name: 'Web' }]);
    expect(ok.slos).toEqual(['api-availability']);
    expect((await a.inject({ method: 'GET', url: '/api/catalog/service/ghost' })).statusCode).toBe(404);
    await a.close();
  });

  it('GET /api/catalog/lookup returns brief info and plain names for unknown services', async () => {
    const a = await app(CATALOG);
    const j = (await a.inject({ method: 'GET', url: '/api/catalog/lookup?names=API,ghost,web' })).json() as { items: Array<{ name: string; service?: { id: string; tier: number; runbook?: string } }> };
    expect(j.items.map(i => i.name)).toEqual(['API', 'ghost', 'web']);
    expect(j.items[0]?.service).toMatchObject({ id: 'api', tier: 1 });
    expect(j.items[1]?.service).toBeUndefined();
    expect(j.items[2]?.service?.runbook).toBe('https://runbooks.example.com/web');
    await a.close();
  });

  it('GET /api/catalog/lookup caps at 20 names', async () => {
    const a = await app(CATALOG);
    const names = Array.from({ length: 30 }, (_, i) => `s${i}`).join(',');
    const j = (await a.inject({ method: 'GET', url: `/api/catalog/lookup?names=${names}` })).json() as { items: unknown[] };
    expect(j.items).toHaveLength(20);
    await a.close();
  });

  it('exposes only team/role owners (no person fields)', async () => {
    const a = await app(CATALOG);
    const body = (await a.inject({ method: 'GET', url: '/api/catalog' })).body;
    expect(body).not.toMatch(/"(author|login|person)"/);
    await a.close();
  });
});
