// Routes for deps. Empty base (R3-0); the endpoints land in their package.
import type { FastifyInstance } from 'fastify';
import type { DepsService } from '../deps/service.js';

export async function depsRoutes(_app: FastifyInstance, _opts: { deps: DepsService }): Promise<void> {}
