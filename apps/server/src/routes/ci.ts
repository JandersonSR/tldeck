// CI health (read-only on GitHub): summary per workflow and a manual refresh.
import type { FastifyInstance } from 'fastify';
import type { CiService } from '../ci/service.js';

export async function ciRoutes(app: FastifyInstance, opts: { ci: CiService }): Promise<void> {
  const { ci } = opts;
  app.get('/api/ci', async () => ci.view());
  app.post('/api/ci/refresh', async () => { await ci.refresh(); return ci.view(); });
}
