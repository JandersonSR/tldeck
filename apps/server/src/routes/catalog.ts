// Catalog routes (read-only): services, owners (teams), runbooks and dependencies.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CatalogService as CatalogEntry } from '../insights/contracts.js';
import type { CatalogService } from '../catalog/service.js';

const IdParams = z.object({ id: z.string().trim().min(1).max(64) });
const LookupQuery = z.object({ names: z.string().max(2000).default('') });
const MAX_NAMES = 20;

const brief = (s: CatalogEntry) => ({ id: s.id, name: s.name, owner: s.owner, ...(s.runbook ? { runbook: s.runbook } : {}), tier: s.tier });

export async function catalogRoutes(app: FastifyInstance, opts: { catalog: CatalogService }): Promise<void> {
  const { catalog } = opts;

  app.get('/api/catalog', async () => ({ summary: catalog.summary(), services: catalog.services() }));

  app.get('/api/catalog/service/:id', async (req, reply) => {
    const p = IdParams.safeParse(req.params);
    const service = p.success ? catalog.lookup(p.data.id) : undefined;
    if (!service) return reply.code(404).send({ error: 'service not found' });
    return {
      service,
      dependents: catalog.dependents(service.id).map(d => ({ id: d.id, name: d.name })),
      slos: service.slos,
    };
  });

  app.get('/api/catalog/lookup', async (req, reply) => {
    const q = LookupQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid names' });
    const names = [...new Set(q.data.names.split(',').map(n => n.trim()).filter(Boolean))].slice(0, MAX_NAMES);
    return { items: names.map(name => { const s = catalog.lookup(name); return { name, ...(s ? { service: brief(s) } : {}) }; }) };
  });
}
