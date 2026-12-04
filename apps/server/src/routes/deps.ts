// Dependency and secret-scanning health (read-only on GitHub): view and a manual refresh.
import type { FastifyInstance } from 'fastify';
import type { DepsService } from '../deps/service.js';

export async function depsRoutes(app: FastifyInstance, opts: { deps: DepsService }): Promise<void> {
  const { deps } = opts;
  app.get('/api/deps', async () => deps.view());
  app.post('/api/deps/refresh', async (_req, reply) => {
    void deps.refresh().catch(() => undefined);
    return reply.code(202).send({ accepted: true });
  });
}
