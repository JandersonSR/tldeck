import type { FastifyInstance } from 'fastify';
import type { RiskService } from '../risk/service.js';
import type { DeckStore } from '../store/store.js';

export interface RiskRoutesOpts { risk: RiskService; store: DeckStore }

export async function riskRoutes(app: FastifyInstance, opts: RiskRoutesOpts): Promise<void> {
  const { risk } = opts;

  app.get('/api/risk', async () => ({ items: await risk.open() }));

  app.get('/api/risk/pr', async (req, reply) => {
    const url = (req.query as { url?: string }).url;
    if (!url) return reply.code(400).send({ error: 'url required' });
    const doc = await risk.get(url);
    return doc ?? reply.code(404).send({ error: 'not found' });
  });
}
