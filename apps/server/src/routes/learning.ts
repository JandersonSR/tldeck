// Learning themes (by theme, never by person): GET /api/learning?days=14..365.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { LearningService } from '../learning/service.js';

const Query = z.object({ days: z.coerce.number().int().min(14).max(365).optional() });

export async function learningRoutes(app: FastifyInstance, opts: { learning: LearningService }): Promise<void> {
  const { learning } = opts;
  app.get('/api/learning', async (req) => {
    const q = Query.parse(req.query);
    return learning.summary(q.days);
  });
}
