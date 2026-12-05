import { describe, expect, it } from 'vitest';
import { DeckStore } from '../store/store.js';
import { LedgerRepo } from './repos.js';
import type { LedgerEntry } from './types.js';

const T0 = Date.parse('2026-11-16T12:00:00Z');
const memStore = async () => {
  const s = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: ':memory:' });
  await s.connect();
  return s;
};
const entry = (over: Partial<LedgerEntry>): Omit<LedgerEntry, '_id'> => ({
  agentId: 'a1', level: 'junior', origin: { provider: 'discord', channelId: 'C1', messageId: 'm', url: 'u' }, authorId: 'owner-1',
  titleMasked: 't', requestMasked: 'r', status: 'queued', model: 'sonnet', tools: [], denied: [], costUsd: 0, durationMs: 0, turns: 0,
  outputHash: '', replyIds: [], feedback: null, maskedCount: 0, attempts: 0, priority: 0, createdAt: new Date(T0), ...over,
});

describe('LedgerRepo queue', () => {
  it('orders by priority, then age, and hides entries still waiting for notBefore', async () => {
    const repo = new LedgerRepo(await memStore());
    const sched = await repo.create(entry({ priority: 3, createdAt: new Date(T0 - 5000) }));
    const later = await repo.create(entry({ priority: 0, createdAt: new Date(T0 + 2000) }));
    const first = await repo.create(entry({ priority: 0, createdAt: new Date(T0) }));
    const waiting = await repo.create(entry({ priority: 0, createdAt: new Date(T0 - 9000), notBefore: new Date(T0 + 60_000) }));
    await repo.create(entry({ status: 'answered' }));

    expect((await repo.queued(T0)).map(e => e._id)).toEqual([first._id, later._id, sched._id]);
    expect((await repo.queued(T0 + 60_000)).map(e => e._id)).toEqual([waiting._id, first._id, later._id, sched._id]);
  });

  it('recoverRunning requeues with one more attempt and fails past the limit', async () => {
    const repo = new LedgerRepo(await memStore());
    const ok = await repo.create(entry({ status: 'running', attempts: 2, startedAt: new Date(T0), leaseUntil: new Date(T0) }));
    const over = await repo.create(entry({ status: 'running', attempts: 3 }));
    expect(await repo.recoverRunning(3)).toEqual({ requeued: 1, failed: 1 });
    expect(await repo.get(ok._id)).toMatchObject({ status: 'queued', attempts: 3 });
    expect((await repo.get(ok._id))!.leaseUntil).toBeUndefined();
    expect(await repo.get(over._id)).toMatchObject({ status: 'failed', attempts: 4, error: 'interrupted too many times' });
  });

  it('runsSince counts runs of every agent but not refused or queued entries', async () => {
    const repo = new LedgerRepo(await memStore());
    await repo.create(entry({ agentId: 'a1', status: 'answered' }));
    await repo.create(entry({ agentId: 'a2', status: 'failed' }));
    await repo.create(entry({ agentId: 'a2', status: 'refused' }));
    await repo.create(entry({ agentId: 'a1', status: 'queued' }));
    await repo.create(entry({ agentId: 'a1', status: 'answered', createdAt: new Date(T0 - 86_400_000 * 2) }));
    expect(await repo.runsSince(new Date(T0 - 1000))).toBe(2);
  });
});
