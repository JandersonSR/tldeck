// Worker pool: OFFICE_CONCURRENCY, one run per agent, area locks, priority + age order, atomic pick, kill switch, stop.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunHandle, RunResult, RunSpec } from '../agents/claude-runner.js';
import { parseConfig } from '../config.js';
import { officeRoutes } from '../routes/office.js';
import { DeckStore } from '../store/store.js';
import { LedgerRepo, StateRepo } from './repos.js';
import { OfficeService, type OfficeWriter } from './service.js';
import type { LedgerEntry } from './types.js';

const T0 = Date.parse('2026-11-16T12:00:00Z');
const OWNER = 'owner-1';
const noop = () => undefined;

const card = (id: string, areas: string[] = []) => `---
id: ${id}
nome: ${id.toUpperCase()}
cargo: Support
nivel: estagiario
objetivo_continuo: Answer questions
${areas.length ? `areas: [${areas.join(', ')}]\n` : ''}gatilhos:
  canais: [support]
  mencao: false
orcamento:
  modelo: sonnet
  max_execucoes_dia: 50
  timeout_min: 1
dados:
  links_permitidos: []
---
Be helpful.`;

const okResult = (): RunResult => ({
  ok: true, timedOut: false, cancelled: false, resultText: JSON.stringify({ answer: 'done', confidence: 'high', andon: { raised: false } }),
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.01, durationMs: 5, turns: 1 },
});

let tmps: string[] = [];
afterEach(() => { for (const d of tmps) fs.rmSync(d, { recursive: true, force: true }); tmps = []; });

interface Pending { spec: RunSpec; agent: string; finish: (r?: Partial<RunResult>) => void; cancelled: boolean }

async function setup(o: { cards: Array<[string, string[]?]>; concurrency?: number }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-pool-'));
  tmps.push(dir);
  for (const [id, areas] of o.cards) fs.writeFileSync(path.join(dir, `${id}.md`), card(id, areas));
  const store = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
  await store.connect();
  const cfg = parseConfig({
    STORAGE: 'sqlite', DISCORD_BOT_TOKEN: 'tok', OFFICE_ENABLED: '1', OFFICE_OWNER_CHAT_USER_ID: OWNER, OFFICE_CHANNELS: 'support=C1',
    OFFICE_AGENTS_DIR: dir, TEAM_TZ_OFFSET_MIN: '0', OFFICE_DIGEST_TIMES: '23:59', ...(o.concurrency ? { OFFICE_CONCURRENCY: String(o.concurrency) } : {}),
  });
  const clock = { t: T0 };
  const pending: Pending[] = [];
  const writer: OfficeWriter = {
    me: async () => ({ id: 'bot-1', username: 'deck' }),
    getMessage: async () => { throw new Error('not used'); },
    react: async () => undefined, startThread: async () => 'T1', send: async () => ({ id: 'r1' }), sendAsPersona: async () => ({ id: 'p1' }),
    reactionUsers: async () => [], allowThread: noop, openDm: async () => 'DM1', sendWithButtons: async () => ({ id: 'b1' }), respondInteraction: async () => undefined,
  };
  const svc = new OfficeService(cfg, store, s => ({ text: s }), { warn: noop, error: noop }, { send: async () => true }, {
    reader: { messagesSince: async () => [] }, writer, now: () => clock.t, poll: false,
    run: (spec): RunHandle => {
      let resolve!: (r: RunResult) => void;
      const promise = new Promise<RunResult>(r => { resolve = r; });
      const p: Pending = {
        spec, agent: path.basename(spec.cwd ?? ''), cancelled: false,
        finish: r => resolve({ ...okResult(), ...r }),
      };
      pending.push(p);
      return { promise, cancel: () => { p.cancelled = true; resolve({ ...okResult(), ok: false, cancelled: true, resultText: '', error: 'cancelled' }); } };
    },
  });
  await svc.start();
  const ledger = new LedgerRepo(store);
  let n = 0;
  const add = (agentId: string, over: Partial<LedgerEntry> = {}) => ledger.create({
    agentId, level: 'intern', origin: { provider: 'discord', channelId: 'C1', messageId: `m${++n}`, url: 'u' }, authorId: OWNER,
    titleMasked: `title ${n}`, requestMasked: `request ${n}`, status: 'queued', model: 'sonnet', tools: [], denied: [], costUsd: 0, durationMs: 0,
    turns: 0, outputHash: '', replyIds: [], feedback: null, maskedCount: 0, attempts: 0, priority: 0, createdAt: new Date(T0 + n), ...over,
  });
  const inFlight = () => pending.filter(p => !p.cancelled && !done.has(p));
  const done = new Set<Pending>();
  const finish = async (p: Pending) => { done.add(p); p.finish(); await svc.idle(); };
  return { svc, store, clock, ledger, add, pending, inFlight, finish, state: new StateRepo(store), cfg };
}

const agentsOf = (ps: Pending[]) => ps.map(p => p.agent);

describe('office worker pool', () => {
  it('runs up to OFFICE_CONCURRENCY entries at once and starts the next when one finishes', async () => {
    const t = await setup({ cards: [['a'], ['b'], ['c']], concurrency: 2 });
    await t.add('a'); await t.add('b'); await t.add('c');
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(2));
    await new Promise(r => setTimeout(r, 30));
    expect(t.pending).toHaveLength(2); // the third waits for a free slot
    expect(agentsOf(t.pending)).toEqual(['a', 'b']);
    t.pending[0]!.finish();
    await vi.waitFor(() => expect(t.pending).toHaveLength(3));
    expect(t.pending[2]!.agent).toBe('c');
    t.pending[1]!.finish(); t.pending[2]!.finish();
    await t.svc.idle();
    expect((await t.ledger.countsByStatus())).toMatchObject({ answered: 3, queued: 0, running: 0 });
  });

  it('without OFFICE_CONCURRENCY it is sequential (one run at a time, in order)', async () => {
    const t = await setup({ cards: [['a'], ['b']] });
    expect(t.cfg.office.concurrency).toBe(1);
    await t.add('a'); await t.add('b');
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(1));
    await new Promise(r => setTimeout(r, 30));
    expect(t.pending).toHaveLength(1);
    t.pending[0]!.finish();
    await vi.waitFor(() => expect(t.pending).toHaveLength(2));
    expect(agentsOf(t.pending)).toEqual(['a', 'b']);
    t.pending[1]!.finish();
    await t.svc.idle();
  });

  it('never runs the same agent twice at once, and does not let it block other agents', async () => {
    const t = await setup({ cards: [['a'], ['b']], concurrency: 4 });
    await t.add('a'); await t.add('a'); await t.add('b');
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(2));
    await new Promise(r => setTimeout(r, 30));
    expect(agentsOf(t.pending)).toEqual(['a', 'b']); // the second "a" entry waits, "b" overtakes it
    t.pending[0]!.finish();
    await vi.waitFor(() => expect(t.pending).toHaveLength(3));
    expect(t.pending[2]!.agent).toBe('a');
    t.pending[1]!.finish(); t.pending[2]!.finish();
    await t.svc.idle();
  });

  it('agents that share an area never run together; others do', async () => {
    const t = await setup({ cards: [['a', ['billing']], ['b', ['billing', 'docs']], ['c', ['docs-x']], ['d']], concurrency: 4 });
    await t.add('a'); await t.add('b'); await t.add('c'); await t.add('d');
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(3));
    await new Promise(r => setTimeout(r, 30));
    expect(agentsOf(t.pending)).toEqual(['a', 'c', 'd']); // "b" shares "billing" with "a"
    t.pending[0]!.finish();
    await vi.waitFor(() => expect(t.pending).toHaveLength(4));
    expect(t.pending[3]!.agent).toBe('b');
    for (const p of t.pending.slice(1)) p.finish();
    await t.svc.idle();
  });

  it('picks by priority, then by age', async () => {
    const t = await setup({ cards: [['a'], ['b'], ['c'], ['d']] });
    await t.add('a', { priority: 3, createdAt: new Date(T0 - 5000) });
    await t.add('b', { priority: 0, createdAt: new Date(T0 + 2) });
    await t.add('c', { priority: 0, createdAt: new Date(T0 + 1) });
    await t.add('d', { priority: 1, createdAt: new Date(T0 - 9000) });
    await t.svc.tick();
    for (let i = 1; i <= 4; i++) {
      await vi.waitFor(() => expect(t.pending).toHaveLength(i));
      t.pending[i - 1]!.finish();
    }
    await t.svc.idle();
    expect(agentsOf(t.pending)).toEqual(['c', 'b', 'd', 'a']);
  });

  it('claims atomically: a second claim fails and concurrent ticks start the entry once', async () => {
    const t = await setup({ cards: [['a'], ['b']], concurrency: 4 });
    const e = await t.add('a');
    const now = new Date(T0);
    const [x, y] = await Promise.all([t.ledger.claim(e._id, now, now), t.ledger.claim(e._id, now, now)]);
    expect([x, y].filter(Boolean)).toHaveLength(1);
    await t.ledger.update(e._id, { status: 'queued' });
    await Promise.all([t.svc.tick(), t.svc.tick(), t.svc.tick()]);
    await t.add('b');
    await Promise.all([t.svc.tick(), t.svc.tick()]);
    await vi.waitFor(() => expect(t.pending).toHaveLength(2));
    await new Promise(r => setTimeout(r, 30));
    expect(agentsOf(t.pending).sort()).toEqual(['a', 'b']);
    for (const p of t.pending) p.finish();
    await t.svc.idle();
  });

  it('pause-all stops new picks but lets running ones finish; resume starts the rest', async () => {
    const t = await setup({ cards: [['a'], ['b']], concurrency: 1 });
    await t.add('a'); await t.add('b');
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(1));
    await t.svc.pauseAll(true);
    t.pending[0]!.finish();
    await t.svc.idle();
    expect(t.pending).toHaveLength(1);
    expect(await t.svc.queue()).toMatchObject({ pausedAll: true, counts: { queued: 1, answered: 1 } });
    await t.svc.pauseAll(false);
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(2));
    t.pending[1]!.finish();
    await t.svc.idle();
  });

  it('respects resumeAt (usage limit window) and notBefore', async () => {
    const t = await setup({ cards: [['a'], ['b']], concurrency: 2 });
    await t.state.set('office:resumeAt', { at: T0 + 60_000 });
    await t.add('a');
    await t.svc.tick(); await t.svc.idle();
    expect(t.pending).toHaveLength(0);
    expect((await t.svc.queue()).resumeAt).toBe(T0 + 60_000);
    t.clock.t = T0 + 61_000;
    await t.add('b', { notBefore: new Date(T0 + 120_000) });
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(1));
    await new Promise(r => setTimeout(r, 30));
    expect(agentsOf(t.pending)).toEqual(['a']); // "b" is not due yet
    expect((await t.svc.queue()).resumeAt).toBeUndefined();
    t.pending[0]!.finish();
    await t.svc.idle();
  });

  it('stop() cancels every run, puts them back in the queue without using an attempt, and waits for them', async () => {
    const t = await setup({ cards: [['a'], ['b'], ['c']], concurrency: 3 });
    await t.add('a'); await t.add('b'); await t.add('c');
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(3));
    await t.svc.stop();
    expect(t.pending.every(p => p.cancelled)).toBe(true);
    const items = await t.svc.ledger(10);
    expect(items.map(i => i.status)).toEqual(['queued', 'queued', 'queued']);
    expect(items.every(i => i.attempts === 0 && !i.leaseUntil && !i.startedAt)).toBe(true);
  });

  it('the queue route returns counts, the running list, the kill switch and the limit window', async () => {
    const t = await setup({ cards: [['a'], ['b']], concurrency: 1 });
    const app = Fastify();
    await app.register(officeRoutes, { office: t.svc });
    await t.add('a', { titleMasked: 'first job' }); await t.add('b');
    await t.svc.tick();
    await vi.waitFor(() => expect(t.pending).toHaveLength(1));
    const body = (await app.inject({ method: 'GET', url: '/api/office/queue' })).json();
    expect(body).toMatchObject({
      counts: { queued: 1, running: 1, answered: 0, andon: 0, failed: 0, refused: 0 }, pausedAll: false, concurrency: 1,
      running: [{ agentId: 'a', title: 'first job' }],
    });
    expect(typeof body.running[0].startedAt).toBe('string');
    expect(body.resumeAt).toBeUndefined();
    t.pending[0]!.finish();
    await vi.waitFor(() => expect(t.pending).toHaveLength(2));
    t.pending[1]!.finish();
    await t.svc.idle();
    await app.close();
  });
});
