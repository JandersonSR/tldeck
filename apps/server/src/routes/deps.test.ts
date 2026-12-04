import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { DepsService } from '../deps/service.js';
import { depsRoutes } from './deps.js';

describe('deps routes', () => {
  it('GET returns the view and POST refresh answers 202', async () => {
    let refreshed = 0;
    const view = { summary: { configured: true, repos: 0, critical: 0, high: 0, secretAlerts: 0, unavailable: 0 }, repos: [], errors: [] };
    const deps = { view: () => view, refresh: async () => { refreshed++; } } as unknown as DepsService;
    const app = Fastify();
    await app.register(depsRoutes, { deps });
    expect((await app.inject({ method: 'GET', url: '/api/deps' })).json()).toEqual(view);
    const res = await app.inject({ method: 'POST', url: '/api/deps/refresh' });
    expect(res.statusCode).toBe(202);
    expect(refreshed).toBe(1);
    await app.close();
  });
});
