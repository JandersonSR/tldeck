import { describe, expect, it } from 'vitest';
import { DiscordGateway, GATEWAY_INTENTS, type GatewayInteraction, type GatewaySocket, type GatewayTimers } from './gateway.js';
import type { DiscordMessage } from '../sources/discord.js';

class FakeSocket implements GatewaySocket {
  sent: Array<{ op: number; d: unknown }> = [];
  closed: Array<{ code?: number | undefined }> = [];
  onopen: GatewaySocket['onopen'] = null;
  onmessage: GatewaySocket['onmessage'] = null;
  onclose: GatewaySocket['onclose'] = null;
  onerror: GatewaySocket['onerror'] = null;
  constructor(readonly url: string) {}
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close(code?: number) { this.closed.push({ code }); }
  /** Server frame. */
  push(frame: object) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  drop(code: number) { this.onclose?.({ code }); }
  ops() { return this.sent.map(f => f.op); }
}

function harness(over: { gatewayStatus?: number; random?: number } = {}) {
  const sockets: FakeSocket[] = [];
  const timeouts: Array<{ id: number; at: number; fn: () => void; ms: number }> = [];
  let now = 0;
  let nextId = 1;
  const timers: GatewayTimers = {
    setTimeout: (fn, ms) => { const t = { id: nextId++, at: now + ms, fn, ms }; timeouts.push(t); return t.id; },
    clearTimeout: h => { const i = timeouts.findIndex(t => t.id === h); if (i >= 0) timeouts.splice(i, 1); },
    random: () => over.random ?? 0.5,
  };
  const messages: DiscordMessage[] = [];
  const interactions: GatewayInteraction[] = [];
  const urlsFetched: string[] = [];
  const warnings: string[] = [];
  let status = over.gatewayStatus ?? 200;
  const gw = new DiscordGateway({
    token: 'secret-token',
    fetcher: (async (url: string, init: RequestInit) => {
      urlsFetched.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
      return new Response(JSON.stringify({ url: 'wss://gateway.example.com' }), { status });
    }) as unknown as typeof fetch,
    socketFactory: url => { const s = new FakeSocket(url); sockets.push(s); return s; },
    timers,
    log: { warn: (o, m) => { warnings.push(JSON.stringify(o) + (m ?? '')); } },
    onMessage: m => messages.push(m),
    onInteraction: i => interactions.push(i),
  });
  /** Runs the earliest pending timer (and lets promises settle). */
  const fire = async () => {
    timeouts.sort((a, b) => a.at - b.at);
    const t = timeouts.shift()!;
    now = t.at;
    t.fn();
    await new Promise(r => setImmediate(r));
  };
  const settle = () => new Promise(r => setImmediate(r));
  return { gw, sockets, timeouts, messages, interactions, urlsFetched, warnings, fire, settle, setStatus: (s: number) => { status = s; } };
}

const hello = (ms = 40_000) => ({ op: 10, d: { heartbeat_interval: ms } });
const ready = (seq = 1) => ({ op: 0, t: 'READY', s: seq, d: { session_id: 'sess', resume_gateway_url: 'wss://resume.example.com' } });

describe('DiscordGateway', () => {
  it('finds the url, identifies with the intents and heartbeats with jitter after HELLO', async () => {
    const h = harness();
    h.gw.start();
    await h.settle();
    expect(h.urlsFetched[0]).toContain('/gateway/bot Bot secret-token');
    const s = h.sockets[0]!;
    expect(s.url).toBe('wss://gateway.example.com/?v=10&encoding=json');
    s.push(hello());
    expect(s.sent[0]).toMatchObject({ op: 2, d: { intents: GATEWAY_INTENTS, token: 'secret-token' } });
    expect(GATEWAY_INTENTS).toBe(1 | 512 | 1024 | 4096 | 32768);
    expect(h.timeouts[0]!.ms).toBe(20_000); // interval * random
    await h.fire();
    expect(s.sent[1]).toEqual({ op: 1, d: null });
    s.push({ op: 11 });
    s.push(ready(5));
    expect(h.gw.ready).toBe(true);
    await h.fire();
    expect(s.sent[2]).toEqual({ op: 1, d: 5 }); // last sequence
  });

  it('emits MESSAGE_CREATE and INTERACTION_CREATE and ignores malformed payloads', async () => {
    const h = harness();
    h.gw.start();
    await h.settle();
    const s = h.sockets[0]!;
    s.push(hello()); s.push(ready());
    s.push({ op: 0, t: 'MESSAGE_CREATE', s: 2, d: { id: '1', channel_id: 'C1', content: 'hi', timestamp: '2026-01-01T00:00:00Z', author: { id: 'owner-1', username: 'u' } } });
    s.push({ op: 0, t: 'MESSAGE_CREATE', s: 3, d: { nope: true } });
    s.push({ op: 0, t: 'INTERACTION_CREATE', s: 4, d: { id: '9', token: 'itok', type: 3, data: { custom_id: 'needs:a:done' }, user: { id: 'owner-1' } } });
    s.onmessage?.({ data: 'not json' });
    expect(h.messages.map(m => m.content)).toEqual(['hi']);
    expect(h.interactions.map(i => i.data?.custom_id)).toEqual(['needs:a:done']);
  });

  it('a missing ACK closes the socket and reconnects resuming the session', async () => {
    const h = harness();
    h.gw.start();
    await h.settle();
    const s = h.sockets[0]!;
    s.push(hello()); s.push(ready(7));
    await h.fire(); // beat 1
    await h.fire(); // no ACK arrived: zombie
    expect(s.closed[0]!.code).toBe(4000);
    expect(h.gw.ready).toBe(false);
    await h.fire(); // reconnect timer
    const s2 = h.sockets[1]!;
    expect(s2.url).toBe('wss://resume.example.com/?v=10&encoding=json');
    s2.push(hello());
    expect(s2.sent[0]).toEqual({ op: 6, d: { token: 'secret-token', session_id: 'sess', seq: 7 } });
    s2.push({ op: 0, t: 'RESUMED', s: 8, d: {} });
    expect(h.gw.ready).toBe(true);
  });

  it('RECONNECT resumes; INVALID_SESSION false identifies again, true resumes', async () => {
    const h = harness();
    h.gw.start();
    await h.settle();
    h.sockets[0]!.push(hello()); h.sockets[0]!.push(ready(3));
    h.sockets[0]!.push({ op: 7 });
    await h.fire();
    const s2 = h.sockets[1]!;
    s2.push(hello());
    expect(s2.ops()).toEqual([6]);
    s2.push({ op: 9, d: true });
    await h.fire();
    const s3 = h.sockets[2]!;
    s3.push(hello());
    expect(s3.ops()).toEqual([6]);
    s3.push({ op: 9, d: false });
    await h.fire();
    const s4 = h.sockets[3]!;
    expect(s4.url).toContain('gateway.example.com'); // resume url forgotten
    s4.push(hello());
    expect(s4.ops()).toEqual([2]);
  });

  it('server-requested heartbeat (op 1) answers at once', async () => {
    const h = harness();
    h.gw.start();
    await h.settle();
    const s = h.sockets[0]!;
    s.push(hello()); s.push(ready(4)); s.push({ op: 1 });
    expect(s.sent.at(-1)).toEqual({ op: 1, d: 4 });
  });

  it('reconnects with a capped exponential backoff and resets it after READY', async () => {
    const h = harness({ random: 1 });
    h.gw.start();
    await h.settle();
    const waits: number[] = [];
    for (let i = 0; i < 9; i++) {
      h.sockets.at(-1)!.drop(1006);
      waits.push(h.timeouts.at(-1)!.ms);
      await h.fire();
    }
    expect(waits.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(Math.max(...waits)).toBe(60_000);
    const s = h.sockets.at(-1)!;
    s.push(hello()); s.push(ready());
    s.drop(1006);
    expect(h.timeouts.at(-1)!.ms).toBe(1000);
  });

  it('keeps retrying when the gateway url cannot be fetched, and gives up on a refused token or fatal close', async () => {
    const h = harness({ gatewayStatus: 503 });
    h.gw.start();
    await h.settle();
    expect(h.sockets).toHaveLength(0);
    expect(h.timeouts).toHaveLength(1);
    h.setStatus(200);
    await h.fire();
    expect(h.sockets).toHaveLength(1);
    h.sockets[0]!.drop(4004); // authentication failed
    expect(h.timeouts).toHaveLength(0);
    expect(h.gw.ready).toBe(false);
    expect(h.warnings.join('\n')).not.toContain('secret-token');

    const h2 = harness({ gatewayStatus: 401 });
    h2.gw.start();
    await h2.settle();
    expect(h2.timeouts).toHaveLength(0);
  });

  it('stop() closes the socket normally and cancels all timers', async () => {
    const h = harness();
    h.gw.start();
    await h.settle();
    const s = h.sockets[0]!;
    s.push(hello()); s.push(ready());
    await h.gw.stop();
    expect(s.closed).toEqual([{ code: 1000 }]);
    expect(h.timeouts).toHaveLength(0);
    expect(h.gw.ready).toBe(false);
    s.drop(1006); // late events do nothing
    expect(h.timeouts).toHaveLength(0);
  });
});
