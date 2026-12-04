import type { FastifyInstance } from 'fastify';

// Stub of the shared base: the feature package fills in the routes and the opts type.
export async function reportRoutes(app: FastifyInstance, opts: Record<string, unknown>): Promise<void> {
  void app; void opts;
}
