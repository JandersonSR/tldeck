// Routes for finops. Empty base (R3-0); the endpoints land in their package.
import type { FastifyInstance } from 'fastify';
import type { FinOpsService } from '../finops/service.js';

export async function finopsRoutes(_app: FastifyInstance, _opts: { finops: FinOpsService }): Promise<void> {}
