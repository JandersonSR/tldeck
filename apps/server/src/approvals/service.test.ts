import { describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import type { OfficeService, OfficeWriter } from '../office/service.js';
import type { NeedsItem } from '../office/types.js';
import { DeckStore } from '../store/store.js';
import { ApprovalsService } from './service.js';

const T0 = Date.parse('2026-11-16T12:00:00Z');
const OWNER = 'owner-1';
const noop = () => undefined;
const mask = (s: string) => ({ text: s, total: 0 });

const need = (id: string, createdAt = T0 + 1000): NeedsItem => ({
  _id: id, kind: 'andon', agentId: 'nina', ledgerId: 'l1', title: `Need ${id}`, detail: 'detail', link: 'https://example.com', status: 'open', createdAt: new Date(createdAt),
});

async function setup(over: Record<string, string> = {}) {
  const store = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
  await store.connect();
  const cfg = parseConfig({
    STORAGE: 'sqlite', DISCORD_BOT_TOKEN: 'tok', OFFICE_ENABLED: '1', OFFICE_OWNER_CHAT_USER_ID: OWNER, OFFICE_CHANNELS: 'support=C1',
    OFFICE_APPROVALS: 'on', OFFICE_APPROVALS_CHANNEL_ID: 'CA', OFFICE_APPROVALS_TTL_HOURS: '24', ...over,
  });
  const clock = { t: T0 };
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  let sent = 0;
  let counts: Array<{ emoji: string; count: number }> = [];
  let users: Record<string, string[]> = {};
  const writer = {
    send: async (...args: unknown[]) => { calls.push({ fn: 'send', args }); return { id: `m${++sent}` }; },
    react: async (...args: unknown[]) => { calls.push({ fn: 'react', args }); },
    editMessage: async (...args: unknown[]) => { calls.push({ fn: 'editMessage', args }); },
    reactionCounts: async () => counts,
    reactionUsers: async (_c: string, _m: string, e: string) => users[e] ?? [],
  } as unknown as OfficeWriter;
  const state = { needs: [] as NeedsItem[], resolveNull: false, pauseOk: true, on: true };
  const office = {
    chatWriter: () => (state.on ? writer : undefined),
    needs: async () => state.needs.filter(n => n.status === 'open'),
    resolve: async (id: string, r: string, via: string) => { calls.push({ fn: 'resolve', args: [id, r, via] }); return state.resolveNull ? null : need(id); },
    pause: async (id: string, p: boolean, via: string) => { calls.push({ fn: 'pause', args: [id, p, via] }); return state.pauseOk; },
  } as unknown as OfficeService;
  let mergeCalls = 0;
  const cands = { list: [] as Array<{ url: string; title: string; repo: string; number: number; base: string }> };
  const merge = { candidates: async () => { mergeCalls++; return cands.list; } };
  const svc = new ApprovalsService(cfg, store, office, merge, mask, { warn: noop, error: noop } as never, () => clock.t);
  return {
    svc, store, clock, calls, state, cands, mergeCalls: () => mergeCalls,
    setReactions: (c: typeof counts, u: typeof users) => { counts = c; users = u; },
    fn: (name: string) => calls.filter(c => c.fn === name),
  };
}

describe('ApprovalsService', () => {
  it('does not post a Need twice, and skips the ones from before the first tick', async () => {
    const t = await setup();
    t.state.needs = [need('old', T0 - 5000)];
    await t.svc.tick(); // writes the mark
    expect(t.fn('send')).toHaveLength(0);
    t.state.needs = [need('n1')];
    await t.svc.tick();
    await t.svc.tick();
    expect(t.fn('send')).toHaveLength(1);
    expect(t.fn('send')[0]!.args[0]).toBe('CA');
    expect(t.fn('react').map(c => c.args[2])).toEqual(['✅', '🗑️', '⏸️']);
  });

  it('a reaction from someone else does nothing', async () => {
    const t = await setup();
    await t.svc.tick();
    t.state.needs = [need('n1')];
    await t.svc.tick();
    t.setReactions([{ emoji: '✅', count: 2 }], { '✅': ['bot-1', 'stranger'] });
    await t.svc.tick();
    expect(t.fn('resolve')).toHaveLength(0);
    expect((await t.svc.status()).pending).toBe(1);
  });

  it('the owner resolves once, even with two ticks', async () => {
    const t = await setup();
    await t.svc.tick();
    t.state.needs = [need('n1')];
    await t.svc.tick();
    t.setReactions([{ emoji: '✅', count: 2 }], { '✅': ['bot-1', OWNER] });
    await t.svc.tick();
    await t.svc.tick();
    expect(t.fn('resolve')).toEqual([{ fn: 'resolve', args: ['n1', 'done', 'chat'] }]);
    expect(t.fn('editMessage')).toHaveLength(1);
    expect(String(t.fn('editMessage')[0]!.args[2])).toContain('done by the owner');
    expect((await t.svc.status()).recent.find(r => r.kind === 'needs')).toMatchObject({ status: 'acted', action: 'done' });
  });

  it('an item already resolved on the deck becomes stale', async () => {
    const t = await setup();
    await t.svc.tick();
    t.state.needs = [need('n1')];
    await t.svc.tick();
    t.state.resolveNull = true;
    t.setReactions([{ emoji: '🗑️', count: 2 }], { '🗑️': [OWNER] });
    await t.svc.tick();
    expect((await t.svc.status()).recent.find(r => r.kind === 'needs')?.status).toBe('stale');
    expect(String(t.fn('editMessage')[0]!.args[2])).toContain('already resolved on the deck');
  });

  it('an expired item edits the message and does not act', async () => {
    const t = await setup();
    await t.svc.tick();
    t.state.needs = [need('n1')];
    await t.svc.tick();
    t.clock.t = T0 + 25 * 3_600_000;
    t.setReactions([{ emoji: '✅', count: 2 }], { '✅': [OWNER] });
    await t.svc.tick();
    expect(t.fn('resolve')).toHaveLength(0);
    expect(String(t.fn('editMessage')[0]!.args[2])).toContain('expired, use the deck');
    expect((await t.svc.status()).recent.find(r => r.kind === 'needs')?.status).toBe('expired');
  });

  it('pause calls office.pause with via chat', async () => {
    const t = await setup();
    await t.svc.tick();
    t.state.needs = [need('n1')];
    await t.svc.tick();
    t.setReactions([{ emoji: '⏸️', count: 2 }], { '⏸️': [OWNER] });
    await t.svc.tick();
    expect(t.fn('pause')).toEqual([{ fn: 'pause', args: ['nina', true, 'chat'] }]);
  });

  it('two action reactions are ambiguous: one note, nothing executed', async () => {
    const t = await setup();
    await t.svc.tick();
    t.state.needs = [need('n1')];
    await t.svc.tick();
    t.setReactions([{ emoji: '✅', count: 2 }, { emoji: '⏸️', count: 2 }], { '✅': [OWNER], '⏸️': [OWNER] });
    await t.svc.tick();
    await t.svc.tick();
    expect(t.fn('resolve')).toHaveLength(0);
    expect(t.fn('pause')).toHaveLength(0);
    expect(t.fn('editMessage')).toHaveLength(1);
    expect((await t.svc.status()).pending).toBe(1);
  });

  it('merge_ready is posted without reactions and every reaction on it is ignored', async () => {
    const t = await setup();
    t.cands.list = [{ url: 'https://github.com/org/api/pull/7', title: 'Fix', repo: 'org/api', number: 7, base: 'main' }];
    await t.svc.tick();
    await t.svc.tick();
    expect(t.fn('send')).toHaveLength(1);
    expect(t.fn('react')).toHaveLength(0);
    t.setReactions([{ emoji: '✅', count: 2 }], { '✅': [OWNER] });
    await t.svc.tick();
    expect(t.fn('resolve')).toHaveLength(0);
    expect(t.fn('pause')).toHaveLength(0);
    expect((await t.svc.status()).recent[0]).toMatchObject({ kind: 'merge_ready', status: 'info' });
  });

  it('merge_ready off posts nothing and never asks for candidates', async () => {
    const t = await setup({ OFFICE_APPROVALS_MERGE_READY: 'off' });
    t.cands.list = [{ url: 'https://github.com/org/api/pull/7', title: 'Fix', repo: 'org/api', number: 7, base: 'main' }];
    await t.svc.tick();
    expect(t.fn('send')).toHaveLength(0);
    expect(t.mergeCalls()).toBe(0);
  });

  it('off: start() creates no timer and tick does nothing', async () => {
    const t = await setup({ OFFICE_APPROVALS: 'off' });
    t.svc.start();
    expect((t.svc as unknown as { timer?: unknown }).timer).toBeUndefined();
    t.state.needs = [need('n1')];
    await t.svc.tick();
    expect(t.fn('send')).toHaveLength(0);
    expect(await t.svc.status()).toMatchObject({ enabled: false, state: 'off', pending: 0 });
  });

  it('start() sets and stop() clears the timer when on', async () => {
    const t = await setup();
    t.svc.start();
    expect((t.svc as unknown as { timer?: unknown }).timer).toBeDefined();
    t.svc.stop();
    expect((t.svc as unknown as { timer?: unknown }).timer).toBeUndefined();
  });
});
