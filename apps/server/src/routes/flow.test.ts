import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { FlowService } from '../flow/service.js';
import { flowRoutes } from './flow.js';

describe('GET /api/flow', () => {
  it('returns the summary with the thresholds', async () => {
    const details = { wipLimit: 3, overLimit: [{ person: 'ana', open: 4 }], stale: [], thresholds: { review_queue: { hours: 48, samples: 0, fallback: true } } };
    const app = Fastify();
    await app.register(flowRoutes, { flow: { details: async () => details } as unknown as FlowService });
    const res = await app.inject({ method: 'GET', url: '/api/flow' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(details);
    await app.close();
  });
});
