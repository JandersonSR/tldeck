import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { ApprovalsService, ApprovalsStatus } from '../approvals/service.js';
import { approvalsRoutes } from './approvals.js';

const status: ApprovalsStatus = { enabled: true, state: 'on', pending: 1, recent: [{ kind: 'needs', status: 'pending', createdAt: '2026-11-16T12:00:00.000Z' }] };

describe('GET /api/approvals', () => {
  it('returns the status and has no write route', async () => {
    const app = Fastify();
    await app.register(approvalsRoutes, { approvals: { status: async () => status } as unknown as ApprovalsService });
    expect((await app.inject({ method: 'GET', url: '/api/approvals' })).json()).toEqual(status);
    expect((await app.inject({ method: 'POST', url: '/api/approvals' })).statusCode).toBe(404);
    await app.close();
  });
});
