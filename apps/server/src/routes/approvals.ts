// Phone approvals status. Read-only: there is no write route; actions come only from the owner's reactions on the channel.
import type { FastifyInstance } from 'fastify';
import type { ApprovalsService } from '../approvals/service.js';

export async function approvalsRoutes(app: FastifyInstance, opts: { approvals: ApprovalsService }): Promise<void> {
  app.get('/api/approvals', async () => opts.approvals.status());
}
