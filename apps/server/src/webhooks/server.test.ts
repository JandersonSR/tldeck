import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../config.js';
import { createWebhooksApp, startWebhooks, type WebhooksDeps } from './server.js';

const GH = 'g'.repeat(40);
const GEN = 'x'.repeat(40);
const sign = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('hex');

function setup(env: Record<string, string> = {}) {
  const cfg = parseConfig({ STORAGE: 'none', WEBHOOKS_PORT: '4999', WEBHOOKS_GITHUB_SECRET: GH, WEBHOOKS_SECRET: GEN, ...env });
  const calls = { sync: 0, ci: 0, infra: 0, office: 0 };
  const deps = {
    sync: { run: async () => { calls.sync += 1; } },
    ci: { refresh: async () => { calls.ci += 1; } },
    infra: { pollOnce: async () => { calls.infra += 1; } },
    office: { tick: async () => { calls.office += 1; } },
    log: { warn: vi.fn(), error: vi.fn() },
  } as unknown as WebhooksDeps;
  return { cfg, calls, app: createWebhooksApp(cfg, deps) };
}

const gh = (body: string, event: string, delivery: string, secret = GH) => ({
  method: 'POST' as const,
  url: '/hooks/github',
  payload: body,
  headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': `sha256=${sign(secret, body)}` },
});

describe('webhooks server', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('rejects a bad github signature with 401 and does nothing', async () => {
    const { app, calls } = setup();
    const res = await app.inject(gh('{"a":1}', 'push', 'd1', 'wrong-secret'));
    expect(res.statusCode).toBe(401);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(calls.sync).toBe(0);
    await app.close();
  });

  it('valid signature debounces sync.run to one call', async () => {
    const { app, calls } = setup();
    expect((await app.inject(gh('{"a":1}', 'pull_request', 'd1'))).statusCode).toBe(204);
    expect((await app.inject(gh('{"a":2}', 'push', 'd2'))).statusCode).toBe(204);
    expect(calls.sync).toBe(0);
    await vi.advanceTimersByTimeAsync(10_500);
    expect(calls.sync).toBe(1);
    app.stopTimers();
    await app.close();
  });

  it('ignores a repeated delivery id', async () => {
    const { app, calls } = setup();
    await app.inject(gh('{"a":1}', 'push', 'same'));
    await vi.advanceTimersByTimeAsync(10_500);
    await app.inject(gh('{"a":1}', 'push', 'same'));
    await vi.advanceTimersByTimeAsync(10_500);
    expect(calls.sync).toBe(1);
    await app.close();
  });

  it('workflow_run refreshes ci and deployment_status polls infra', async () => {
    const { app, calls } = setup();
    await app.inject(gh('{}', 'workflow_run', 'w1'));
    await app.inject(gh('{}', 'deployment_status', 'w2'));
    await vi.advanceTimersByTimeAsync(10_500);
    expect(calls.ci).toBe(1);
    expect(calls.infra).toBe(1);
    expect(calls.sync).toBe(1);
    await app.close();
  });

  it('accepts generic sources with or without the sha256= prefix, rejects others', async () => {
    const { app, calls } = setup({ WEBHOOKS_SIG_HEADER: 'X-Tldeck-Signature' });
    const body = '{"x":1}';
    const h = (sig: string) => ({ 'content-type': 'application/json', 'x-tldeck-signature': sig });
    expect((await app.inject({ method: 'POST', url: '/hooks/office', payload: body, headers: h(sign(GEN, body)) })).statusCode).toBe(204);
    expect((await app.inject({ method: 'POST', url: '/hooks/grafana', payload: body, headers: h(`sha256=${sign(GEN, body)}`) })).statusCode).toBe(204);
    expect((await app.inject({ method: 'POST', url: '/hooks/generic', payload: body, headers: h('00') })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/hooks/unknown', payload: body, headers: h(sign(GEN, body)) })).statusCode).toBe(404);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.office).toBe(1);
    expect(calls.infra).toBe(1);
    await app.close();
  });

  it('answers 404 when the secret is not configured', async () => {
    const { app } = setup({ WEBHOOKS_GITHUB_SECRET: '', WEBHOOKS_SECRET: '' });
    expect((await app.inject(gh('{}', 'push', 'n1'))).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/hooks/generic', payload: '{}', headers: { 'content-type': 'application/json' } })).statusCode).toBe(404);
    await app.close();
  });

  it('startWebhooks is a noop with close() when the port is off', async () => {
    const cfg = parseConfig({ STORAGE: 'none' });
    const w = await startWebhooks(cfg, {} as WebhooksDeps);
    await expect(w.close()).resolves.toBeUndefined();
  });
});
