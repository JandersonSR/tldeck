// Routes for learning. Empty base (R3-0); the endpoints land in their package.
import type { FastifyInstance } from 'fastify';
import type { LearningService } from '../learning/service.js';

export async function learningRoutes(_app: FastifyInstance, _opts: { learning: LearningService }): Promise<void> {}
