// Authorize merge. The POST is the only write: it needs the deck's own Origin on top of the usual guard.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MergeRefused, type MergeService } from '../merge/service.js';

const Body = z.object({
  url: z.string().url(), sha: z.string().regex(/^[0-9a-f]{40}$/),
  method: z.enum(['squash', 'merge', 'rebase']), token: z.string().min(10).max(200),
}).strict();
const Check = z.object({ url: z.string().url() });
const Audit = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

export async function mergeRoutes(app: FastifyInstance, opts: { merge: MergeService }): Promise<void> {
  const { merge } = opts;
  const { port, webDevPort } = merge.cfg;
  const localOrigin = new RegExp(`^http://(127\\.0\\.0\\.1|localhost):(${port}|${webDevPort})$`);

  app.get('/api/merge/check', async (req) => merge.check(Check.parse(req.query).url));
  app.get('/api/merge/candidates', async () => ({ items: await merge.candidates() }));
  app.get('/api/merge/audit', async (req) => ({ items: await merge.auditList(Audit.parse(req.query).limit) }));

  app.post('/api/merge', async (req, reply) => {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || !localOrigin.test(origin)) return reply.code(403).send({ error: 'origin not allowed' });
    const body = Body.parse(req.body);
    try {
      return await merge.merge(body);
    } catch (e) {
      if (e instanceof MergeRefused) return reply.code(e.statusCode).send({ error: e.message, reasons: e.reasons });
      throw e;
    }
  });
}
