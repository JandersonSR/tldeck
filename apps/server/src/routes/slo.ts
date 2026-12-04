// SLOs and error budget (read-only).
import type { FastifyInstance } from 'fastify';
import type { SloService } from '../slo/service.js';

export async function sloRoutes(app: FastifyInstance, opts: { slo: Pick<SloService, 'summary'> }): Promise<void> {
  app.get('/api/slo', async () => opts.slo.summary());
}
