// FinOps: AI cost and read-only cloud billing (process cost, never per person).
import type { FastifyInstance } from 'fastify';
import type { FinOpsService } from '../finops/service.js';

export async function finopsRoutes(app: FastifyInstance, opts: { finops: Pick<FinOpsService, 'view' | 'refresh'> }): Promise<void> {
  app.get('/api/finops', async () => opts.finops.view());
  app.post('/api/finops/refresh', async () => {
    await opts.finops.refresh();
    return opts.finops.view();
  });
}
