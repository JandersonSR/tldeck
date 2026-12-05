// Office: agents, ledger and "needs you" items. Mutations only act on the owner's behalf (X-Agent-Board guard in app.ts).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { OfficeService } from '../office/service.js';

export async function officeRoutes(app: FastifyInstance, opts: { office: OfficeService }): Promise<void> {
  const { office } = opts;
  app.get('/api/office/status', async () => office.status());
  app.get('/api/office/queue', async () => office.queue());
  app.get('/api/office/agents', async () => office.agents());
  app.get('/api/office/ledger', async (req) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), agentId: z.string().min(1).max(100).optional() }).parse(req.query);
    return { items: await office.ledger(q.limit, q.agentId) };
  });
  app.get('/api/office/needs-you', async (req) => {
    const q = z.object({ status: z.enum(['open', 'resolved']).default('open') }).parse(req.query);
    return { items: await office.needs(q.status) };
  });
  app.post('/api/office/needs-you/:id/resolve', async (req, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(100) }).parse(req.params);
    const { resolution } = z.object({ resolution: z.enum(['done', 'dismissed']) }).parse(req.body);
    const item = await office.resolve(id, resolution);
    return item ?? reply.code(404).send({ error: 'item not found or already resolved' });
  });
  // Kill switch: the office keeps ingesting and queueing, but runs nothing while paused.
  app.post('/api/office/pause-all', async (req) => {
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
    await office.pauseAll(paused);
    return { ok: true, paused };
  });
  app.post('/api/office/agents/:id/pause', async (req, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(100) }).parse(req.params);
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
    return (await office.pause(id, paused)) ? { ok: true, paused } : reply.code(404).send({ error: 'unknown agent' });
  });
}
