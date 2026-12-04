// Routes for approvals. Empty base (R3-0); the endpoints land in their package.
import type { FastifyInstance } from 'fastify';
import type { ApprovalsService } from '../approvals/service.js';

export async function approvalsRoutes(_app: FastifyInstance, _opts: { approvals: ApprovalsService }): Promise<void> {}
