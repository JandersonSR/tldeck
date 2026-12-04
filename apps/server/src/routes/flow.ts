import type { FastifyInstance } from 'fastify';
import type { FlowService } from '../flow/service.js';

export async function flowRoutes(app: FastifyInstance, opts: { flow: FlowService }): Promise<void> {
  app.get('/api/flow', async () => opts.flow.details());
}
