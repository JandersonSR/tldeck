// Inbound webhooks: a second listener on 127.0.0.1 that only nudges the deck to refresh (ADR 0033).
// It never writes data, never echoes input, and never logs bodies or headers.
import { createHmac, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { CiService } from '../ci/service.js';
import type { Log } from '../insights/contracts.js';
import type { InfraService } from '../infra/service.js';
import type { OfficeService } from '../office/service.js';
import type { SyncService } from '../sync/service.js';
import { listenHost } from '../http/security.js';

export interface WebhooksDeps { sync: SyncService; infra: InfraService; office: OfficeService; ci: CiService; log: Log }

const DEBOUNCE_MS = 10_000;
const MAX_DELIVERIES = 1000;
const RATE_PER_MIN = 60;
const GITHUB_SYNC_EVENTS = new Set(['pull_request', 'pull_request_review', 'check_suite', 'workflow_run', 'push']);
const SOURCES = new Set(['grafana', 'generic', 'office']);

const HEX = /^[0-9a-f]{64}$/i;

/** Constant-time check of `[sha256=]<hex>` against HMAC-SHA256(secret, raw). */
export function validSignature(secret: string, raw: Buffer, header: unknown, prefix: boolean | 'optional'): boolean {
  if (typeof header !== 'string') return false;
  let hex = header.trim();
  if (hex.startsWith('sha256=')) hex = hex.slice(7);
  else if (prefix === true) return false;
  if (!HEX.test(hex)) return false;
  const want = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(want, Buffer.from(hex, 'hex'));
}

export function createWebhooksApp(cfg: Config, deps: WebhooksDeps, now: () => number = Date.now): FastifyInstance & { stopTimers(): void } {
  const app = Fastify({ bodyLimit: 1024 * 1024, logger: false });
  const { sync, infra, office, ci, log } = deps;

  // Raw body for HMAC; nothing is parsed (the payload is never used).
  const raw = (_req: FastifyRequest, body: Buffer, done: (err: Error | null, body?: Buffer) => void) => done(null, body);
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, raw);
  app.addContentTypeParser('*', { parseAs: 'buffer' }, raw);

  const fire = (what: string, fn: () => Promise<unknown>) => {
    void Promise.resolve().then(fn).catch(() => log.warn({ what }, 'webhook action failed'));
  };

  let timer: NodeJS.Timeout | undefined;
  const syncSoon = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = undefined; fire('sync', () => sync.run()); }, DEBOUNCE_MS);
    timer.unref?.();
  };

  const seen = new Set<string>();
  const remember = (id: string): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    if (seen.size > MAX_DELIVERIES) seen.delete(seen.values().next().value as string);
    return true;
  };

  let winStart = 0;
  let winCount = 0;
  const limited = (): boolean => {
    const t = now();
    if (t - winStart >= 60_000) { winStart = t; winCount = 0; }
    winCount += 1;
    return winCount > RATE_PER_MIN;
  };

  const bodyOf = (req: FastifyRequest): Buffer => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));

  app.post('/hooks/github', async (req, reply) => {
    const secret = cfg.webhooks.githubSecret;
    if (!secret) return reply.code(404).send();
    if (limited()) return reply.code(429).send();
    if (!validSignature(secret, bodyOf(req), req.headers['x-hub-signature-256'], true)) return reply.code(401).send();
    const delivery = req.headers['x-github-delivery'];
    if (typeof delivery === 'string' && delivery && !remember(delivery)) return reply.code(204).send();
    const event = req.headers['x-github-event'];
    if (event === 'workflow_run') fire('ci', () => ci.refresh());
    if (event === 'deployment_status') fire('infra', () => infra.pollOnce());
    if (typeof event === 'string' && GITHUB_SYNC_EVENTS.has(event)) syncSoon();
    return reply.code(204).send();
  });

  app.post<{ Params: { source: string } }>('/hooks/:source', async (req, reply) => {
    const { source } = req.params;
    const secret = cfg.webhooks.secret;
    if (!secret || !SOURCES.has(source)) return reply.code(404).send();
    if (limited()) return reply.code(429).send();
    if (!validSignature(secret, bodyOf(req), req.headers[cfg.webhooks.sigHeader], 'optional')) return reply.code(401).send();
    if (source === 'grafana') fire('infra', () => infra.pollOnce());
    if (source === 'office') fire('office', () => office.tick());
    return reply.code(204).send();
  });

  return Object.assign(app, { stopTimers: () => { if (timer) clearTimeout(timer); timer = undefined; } });
}

export async function startWebhooks(cfg: Config, deps: WebhooksDeps): Promise<{ close(): Promise<void> }> {
  const port = cfg.webhooks.port;
  if (!port) return { close: async () => undefined };
  if (!cfg.webhooks.githubSecret && !cfg.webhooks.secret) {
    deps.log.warn({}, 'webhooks: port set but no secret configured; every route answers 404');
  }
  const app = createWebhooksApp(cfg, deps);
  await app.listen({ host: listenHost(), port });
  return { close: async () => { app.stopTimers(); await app.close(); } };
}
