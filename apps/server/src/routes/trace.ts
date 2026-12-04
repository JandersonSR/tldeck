// Traceability routes: issue -> PR -> deploy -> incident -> decision. Read-only; "mark as cause" uses PATCH /api/incidents/:id.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isId } from '../store/doc-repo.js';
import type { TraceService } from '../trace/service.js';

const IssueQuery = z.object({ ref: z.string().trim().min(1).max(400) });
const IdParams = z.object({ id: z.string().refine(isId, 'invalid id') });
const AreasQuery = z.object({
  repo: z.string().trim().max(200).regex(/^[\w.-]+\/[\w.-]+$/).optional(),
  days: z.coerce.number().int().min(7).max(365).default(90),
});

export async function traceRoutes(app: FastifyInstance, opts: { trace: TraceService }): Promise<void> {
  const { trace } = opts;

  app.get('/api/trace/issue', async req => trace.issue(IssueQuery.parse(req.query).ref));

  app.get('/api/trace/incident/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const r = await trace.incident(id);
    return r.found ? r : reply.code(404).send({ error: 'not found' });
  });

  app.get('/api/trace/areas', async req => trace.areas(AreasQuery.parse(req.query)));
}
