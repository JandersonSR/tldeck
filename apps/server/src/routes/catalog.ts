// Routes for catalog. Empty base (R3-0); the endpoints land in their package.
import type { FastifyInstance } from 'fastify';
import type { CatalogService } from '../catalog/service.js';

export async function catalogRoutes(_app: FastifyInstance, _opts: { catalog: CatalogService }): Promise<void> {}
