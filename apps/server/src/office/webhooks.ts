// Signed webhook listener: a second, tiny HTTP server bound to 127.0.0.1 only. A POST to /hooks/<source> with a valid
// `X-Hub-Signature-256: sha256=<hmac>` becomes the deck event `webhook:<source>[:<X-GitHub-Event>]`.
// Without a secret every request is refused. Neither the secret nor the payload is ever logged.
import { createHmac, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyBaseLogger } from 'fastify';
import { hashId, type OfficeEvents } from './events.js';

export const WEBHOOK_MAX_BODY = 256 * 1024;
const HOST = '127.0.0.1';
const SOURCE_RE = /^[a-z0-9_-]{1,40}$/i;
const EVENT_RE = /^[a-z0-9_.-]{1,40}$/i;
const ID_RE = /^[\w.:-]{1,100}$/;

type Log = Pick<FastifyBaseLogger, 'warn' | 'error'>;

export function signBody(secret: string, body: Buffer | string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** Timing-safe check of an `sha256=<hex>` header against the HMAC of the raw body. */
export function validSignature(secret: string, body: Buffer, header: string | undefined): boolean {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header ?? '');
  if (!m) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(m[1]!, 'hex'));
}

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export class WebhookListener {
  private server: http.Server | undefined;

  constructor(
    private readonly opts: { port: number; secret: string | undefined },
    private readonly events: OfficeEvents,
    private readonly log: Log,
  ) {}

  /** Port actually bound (useful when started with port 0 in tests). */
  get port(): number | undefined { return (this.server?.address() as AddressInfo | null)?.port; }

  start(): Promise<void> {
    if (this.server) return Promise.resolve();
    if (!this.opts.secret) this.log.warn('OFFICE_WEBHOOK_PORT is set without OFFICE_WEBHOOK_SECRET: every webhook request will be refused');
    const server = http.createServer((req, res) => this.handle(req, res));
    server.headersTimeout = 10_000;
    server.requestTimeout = 15_000;
    server.keepAliveTimeout = 5_000;
    this.server = server;
    return new Promise<void>(resolve => {
      server.once('error', e => {
        this.log.warn({ err: (e as Error).message.split('\n')[0] }, 'office webhook listener could not start');
        this.server = undefined;
        resolve();
      });
      server.listen(this.opts.port, HOST, () => resolve());
    });
  }

  stop(): Promise<void> {
    const s = this.server;
    this.server = undefined;
    if (!s) return Promise.resolve();
    return new Promise<void>(resolve => { s.close(() => resolve()); s.closeAllConnections?.(); });
  }

  private reply(res: http.ServerResponse, status: number, body: Record<string, unknown> = {}): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Connection: 'close' });
    res.end(text);
  }

  /** 413, then cut the connection once the answer is out (the rest of the body is never read). */
  private tooLarge(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.once('finish', () => req.destroy());
    this.reply(res, 413, { error: 'payload too large' });
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    const m = /^\/hooks\/([^/]+)$/.exec(url.pathname);
    if (!m || !SOURCE_RE.test(m[1]!)) { this.reply(res, 404, { error: 'not found' }); req.resume(); return; }
    if (req.method !== 'POST') { this.reply(res, 405, { error: 'method not allowed' }); req.resume(); return; }
    const secret = this.opts.secret;
    if (!secret) { this.reply(res, 503, { error: 'webhooks are not configured' }); req.resume(); return; }
    const declared = Number(one(req.headers['content-length']));
    if (Number.isFinite(declared) && declared > WEBHOOK_MAX_BODY) { this.tooLarge(req, res); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    let aborted = false;
    req.on('data', (c: Buffer) => {
      if (aborted) return;
      size += c.length;
      if (size > WEBHOOK_MAX_BODY) {
        aborted = true;
        this.tooLarge(req, res);
        return;
      }
      chunks.push(c);
    });
    req.on('error', () => { aborted = true; });
    req.on('end', () => {
      if (aborted) return;
      const body = Buffer.concat(chunks);
      if (!validSignature(secret, body, one(req.headers['x-hub-signature-256']))) { this.reply(res, 401, { error: 'invalid signature' }); return; }
      let parsed: unknown;
      try { parsed = JSON.parse(body.toString('utf8')); } catch { this.reply(res, 400, { error: 'invalid JSON' }); return; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { this.reply(res, 400, { error: 'expected a JSON object' }); return; }
      const source = m[1]!.toLowerCase();
      const ghEvent = one(req.headers['x-github-event']);
      const event = ghEvent && EVENT_RE.test(ghEvent) ? ghEvent.toLowerCase() : undefined;
      const delivery = one(req.headers['x-github-delivery']) ?? one(req.headers['x-delivery-id']);
      const id = delivery && ID_RE.test(delivery) ? `${source}:${delivery}` : `${source}:${hashId(body)}`;
      this.events.emit(`webhook:${source}${event ? `:${event}` : ''}`, { id, source, ...(event ? { event } : {}), body: parsed });
      this.reply(res, 202, { ok: true });
    });
  }
}
