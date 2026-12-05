import { afterEach, describe, expect, it } from 'vitest';
import { OfficeEvents, type DeckEvent } from './events.js';
import { signBody, validSignature, WEBHOOK_MAX_BODY, WebhookListener } from './webhooks.js';

const SECRET = 'test-secret-0123456789';
const logs: unknown[][] = [];
const log = { warn: (...a: unknown[]) => { logs.push(a); }, error: (...a: unknown[]) => { logs.push(a); } };
let open: WebhookListener[] = [];
afterEach(async () => { for (const l of open) await l.stop(); open = []; logs.length = 0; });

async function listen(secret: string | null = SECRET) {
  const bus = new OfficeEvents();
  const got: DeckEvent[] = [];
  bus.on(e => { got.push(e); });
  const l = new WebhookListener({ port: 0, secret: secret ?? undefined }, bus, log);
  open.push(l);
  await l.start();
  const url = (p = 'ci') => `http://127.0.0.1:${l.port}/hooks/${p}`;
  return { l, got, url };
}

const post = (url: string, body: string, headers: Record<string, string> = {}, method = 'POST') =>
  fetch(url, { method, body: method === 'GET' ? undefined : body, headers: { 'Content-Type': 'application/json', ...headers } });
const signed = (body: string, extra: Record<string, string> = {}) => ({ 'X-Hub-Signature-256': signBody(SECRET, body), ...extra });

describe('validSignature', () => {
  it('accepts only sha256=<64 hex> matching the body', () => {
    const body = Buffer.from('{"a":1}');
    expect(validSignature(SECRET, body, signBody(SECRET, body))).toBe(true);
    expect(validSignature(SECRET, body, signBody('other', body))).toBe(false);
    expect(validSignature(SECRET, body, signBody(SECRET, body).toUpperCase().replace('SHA256', 'sha256'))).toBe(true);
    for (const bad of [undefined, '', 'sha256=', 'sha256=abc', `sha1=${'0'.repeat(64)}`, `sha256=${'z'.repeat(64)}`, signBody(SECRET, body) + '00']) expect(validSignature(SECRET, body, bad)).toBe(false);
  });
});

describe('WebhookListener', () => {
  it('turns a signed POST into webhook:<source>:<event> with a delivery id, and answers 202', async () => {
    const { got, url } = await listen();
    const body = JSON.stringify({ action: 'closed', pull_request: { title: 'Fix it', merged: true, user: { login: 'ana' } } });
    const r = await post(url('github'), body, signed(body, { 'X-GitHub-Event': 'pull_request', 'X-GitHub-Delivery': 'abc-123' }));
    expect(r.status).toBe(202);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: 'webhook:github:pull_request', id: 'github:abc-123' });
    expect(got[0]!.payload).toMatchObject({ source: 'github', event: 'pull_request', body: { action: 'closed' } });
  });

  it('without an event header the kind is webhook:<source>, and the id falls back to a body hash (replays share it)', async () => {
    const { got, url } = await listen();
    const body = '{"k":"v"}';
    await post(url('ci'), body, signed(body));
    await post(url('ci'), body, signed(body));
    expect(got.map(e => e.kind)).toEqual(['webhook:ci', 'webhook:ci']);
    expect(got[0]!.id).toBe(got[1]!.id);
  });

  it('rejects a bad, wrong or missing signature without emitting', async () => {
    const { got, url } = await listen();
    const body = '{"k":"v"}';
    expect((await post(url(), body)).status).toBe(401);
    expect((await post(url(), body, { 'X-Hub-Signature-256': signBody('wrong-secret', body) })).status).toBe(401);
    expect((await post(url(), body, { 'X-Hub-Signature-256': 'sha256=nothex' })).status).toBe(401);
    expect((await post(url(), body + ' ', signed(body))).status).toBe(401); // tampered body
    expect(got).toHaveLength(0);
  });

  it('refuses everything when no secret is configured, even a correctly signed request', async () => {
    const { got, url } = await listen(null);
    const body = '{"k":"v"}';
    expect((await post(url(), body, signed(body))).status).toBe(503);
    expect((await post(url(), body)).status).toBe(503);
    expect(got).toHaveLength(0);
  });

  it('refuses a body over the limit (declared or streamed) before reading it all', async () => {
    const { got, url } = await listen();
    const big = JSON.stringify({ pad: 'x'.repeat(WEBHOOK_MAX_BODY + 10) });
    const r = await post(url(), big, signed(big)).catch(() => undefined);
    // the server cuts the connection after the 413; either the status arrives or the socket is reset
    if (r) expect(r.status).toBe(413);
    expect(got).toHaveLength(0);
    const ok = '{"small":true}';
    expect((await post(url(), ok, signed(ok))).status).toBe(202);
  });

  it('only POST /hooks/<source>: other paths and methods are refused; bad JSON is a 400', async () => {
    const { got, url, l } = await listen();
    expect((await post(`http://127.0.0.1:${l.port}/other`, '{}', signed('{}'))).status).toBe(404);
    expect((await post(`http://127.0.0.1:${l.port}/hooks/a/b`, '{}', signed('{}'))).status).toBe(404);
    expect((await post(url('bad source!'), '{}', signed('{}'))).status).toBe(404);
    expect((await post(url(), '', {}, 'GET')).status).toBe(405);
    expect((await post(url(), 'not json', signed('not json'))).status).toBe(400);
    expect((await post(url(), '[1,2]', signed('[1,2]'))).status).toBe(400);
    expect(got).toHaveLength(0);
  });

  it('listens on loopback only and never logs the secret or the payload', async () => {
    const { l, url } = await listen();
    const server = (l as unknown as { server: { address(): { address: string } } }).server;
    expect(server.address().address).toBe('127.0.0.1');
    const body = JSON.stringify({ private: 'PAYLOAD-MARKER' });
    await post(url(), body, signed(body));
    await post(url(), body, { 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) });
    const text = JSON.stringify(logs);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('PAYLOAD-MARKER');
  });

  it('stop closes the port', async () => {
    const { l, url } = await listen();
    const u = url();
    await l.stop();
    await expect(post(u, '{}', signed('{}'))).rejects.toThrow();
  });
});
