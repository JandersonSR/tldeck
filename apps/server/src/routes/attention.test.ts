import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../insights/contracts.js';
import { attentionRoutes } from './attention.js';

const item = (id: string, tone: AttentionItem['tone']): AttentionItem => ({ id, kind: 'pr_stale', tone, vars: {}, to: 'deploy' });

describe('GET /api/attention', () => {
  it('is empty without items', async () => {
    const app = Fastify();
    await app.register(attentionRoutes, { sources: [{ attention: async () => [] }] });
    const res = await app.inject({ method: 'GET', url: '/api/attention' });
    expect(res.json()).toEqual({ items: [] });
    await app.close();
  });

  it('puts danger first and survives a failing source', async () => {
    const app = Fastify();
    await app.register(attentionRoutes, {
      sources: [
        { attention: async () => [item('w', 'warning'), item('d', 'danger')] },
        { attention: async () => { throw new Error('boom'); } },
      ],
    });
    const res = await app.inject({ method: 'GET', url: '/api/attention' });
    expect((res.json() as { items: AttentionItem[] }).items.map(i => i.id)).toEqual(['d', 'w']);
    await app.close();
  });
});
