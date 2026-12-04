import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { finopsRoutes } from './finops.js';

describe('finops routes', () => {
  it('GET returns the view and POST refresh refreshes first', async () => {
    let refreshed = 0;
    const view = async () => ({ month: '2026-12', cloudBilling: false, ai: { usd: 1 }, refreshed });
    const app = Fastify();
    await app.register(finopsRoutes, { finops: { view, refresh: async () => { refreshed++; } } as never });
    const g = await app.inject({ method: 'GET', url: '/api/finops' });
    expect(g.statusCode).toBe(200);
    expect(g.json()).toMatchObject({ month: '2026-12', cloudBilling: false });
    const p = await app.inject({ method: 'POST', url: '/api/finops/refresh' });
    expect(p.json()).toMatchObject({ refreshed: 1 });
    await app.close();
  });
});
