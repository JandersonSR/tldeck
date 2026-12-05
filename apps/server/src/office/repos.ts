// Office storage: ledger, audit, "needs you" items and small state (cursors, pauses, digest slot).
// Direct collection access with string _ids; only operators the local (SQLite) store supports; stats in JS.
import { randomBytes } from 'node:crypto';
import type { Collection, Document } from 'mongodb';
import type { DeckStore } from '../store/store.js';
import type { AuditEvent, LedgerEntry, NeedsItem } from './types.js';

const newId = () => randomBytes(12).toString('hex');
const strip = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export interface AgentStats { runs: number; costUsd: number; up: number; down: number; andons: number }

export class LedgerRepo {
  constructor(private readonly store: DeckStore) {}
  private get col() { return this.store.collection('deck_office_ledger') as unknown as Collection<Document>; }

  async create(entry: Omit<LedgerEntry, '_id'>): Promise<LedgerEntry> {
    const doc = { _id: newId(), ...strip(entry) } as LedgerEntry;
    await this.col.insertOne(doc as unknown as Document);
    return doc;
  }

  async get(id: string): Promise<LedgerEntry | null> {
    return (await this.col.findOne({ _id: id } as Document)) as unknown as LedgerEntry | null;
  }

  async update(id: string, set: Partial<Omit<LedgerEntry, '_id'>>, unset: Array<keyof LedgerEntry> = []): Promise<void> {
    const update: Document = { $set: strip(set) };
    if (unset.length) update.$unset = Object.fromEntries(unset.map(k => [k, '']));
    await this.col.updateOne({ _id: id } as Document, update);
  }

  async byMessageId(messageId: string): Promise<LedgerEntry | null> {
    return (await this.col.findOne({ 'origin.messageId': messageId })) as unknown as LedgerEntry | null;
  }

  /** Newest entry of an office thread created after `since` (the follow-up parent). */
  async latestInThread(threadId: string, since: Date): Promise<LedgerEntry | null> {
    const docs = (await this.col.find({ 'origin.threadId': threadId, createdAt: { $gte: since } }).sort({ createdAt: -1 }).limit(1).toArray()) as unknown as LedgerEntry[];
    return docs[0] ?? null;
  }

  async recent(limit: number, agentId?: string): Promise<LedgerEntry[]> {
    const filter: Document = agentId ? { agentId } : {};
    return (await this.col.find(filter).sort({ createdAt: -1 }).limit(limit).toArray()) as unknown as LedgerEntry[];
  }

  /** Runs due now (no `notBefore`, or already reached): lower priority number first, then oldest. */
  async queued(now = Date.now()): Promise<LedgerEntry[]> {
    const filter: Document = { status: 'queued', $or: [{ notBefore: { $exists: false } }, { notBefore: { $lte: new Date(now) } }] };
    return (await this.col.find(filter).sort({ priority: 1, createdAt: 1 }).toArray()) as unknown as LedgerEntry[];
  }

  /**
   * Atomic pick: only one caller can move a queued entry to running (it gets the entry back, the others get null).
   * Sets the start time and the first lease.
   */
  async claim(id: string, now: Date, leaseUntil: Date): Promise<LedgerEntry | null> {
    const r = await this.col.findOneAndUpdate(
      { _id: id, status: 'queued' } as Document,
      { $set: { status: 'running', startedAt: now, leaseUntil } },
      { returnDocument: 'after' },
    );
    return r as unknown as LedgerEntry | null;
  }

  /** Entries in flight, oldest start first. */
  async running(): Promise<LedgerEntry[]> {
    return (await this.col.find({ status: 'running' }).sort({ startedAt: 1 }).toArray()) as unknown as LedgerEntry[];
  }

  /** Entry counts for every status (queue strip). */
  async countsByStatus(): Promise<Record<LedgerEntry['status'], number>> {
    const out: Record<LedgerEntry['status'], number> = { queued: 0, running: 0, answered: 0, andon: 0, failed: 0, refused: 0 };
    for (const d of (await this.col.find({}).toArray()) as unknown as LedgerEntry[]) if (d.status in out) out[d.status]++;
    return out;
  }

  /** Counts by status (queue strip, `!office status`). */
  async countByStatus(status: LedgerEntry['status']): Promise<number> {
    return (await this.col.find({ status }).toArray()).length;
  }

  /**
   * Runs left 'running' by a previous process go back to the queue with one more attempt; past `maxAttempts`
   * they fail instead. Returns how many were requeued and how many failed.
   */
  async recoverRunning(maxAttempts: number, now = new Date()): Promise<{ requeued: number; failed: number }> {
    const out = { requeued: 0, failed: 0 };
    const running = (await this.col.find({ status: 'running' }).toArray()) as unknown as LedgerEntry[];
    for (const e of running) {
      const attempts = (e.attempts ?? 0) + 1;
      if (attempts > maxAttempts) {
        await this.update(e._id, { status: 'failed', attempts, error: 'interrupted too many times', endedAt: now }, ['leaseUntil']);
        out.failed++;
      } else {
        await this.update(e._id, { status: 'queued', attempts }, ['startedAt', 'leaseUntil', 'notBefore']);
        out.requeued++;
      }
    }
    return out;
  }

  /** Runs that count against a daily cap shared by all agents (same rule as the per-agent stats). */
  async runsSince(since: Date): Promise<number> {
    const docs = (await this.col.find({ createdAt: { $gte: since } }).toArray()) as unknown as LedgerEntry[];
    return docs.filter(d => d.status !== 'refused' && d.status !== 'queued').length;
  }

  /** Entries answered (or given feedback) after `since` still count: stats are by creation date. */
  async statsSince(agentId: string, since: Date): Promise<AgentStats> {
    const docs = (await this.col.find({ agentId, createdAt: { $gte: since } }).toArray()) as unknown as LedgerEntry[];
    const s: AgentStats = { runs: 0, costUsd: 0, up: 0, down: 0, andons: 0 };
    for (const d of docs) {
      if (d.status === 'refused' || d.status === 'queued') continue; // never ran: no cost, no use of the daily limit
      s.runs++;
      s.costUsd += d.costUsd ?? 0;
      if (d.feedback === 'up') s.up++;
      if (d.feedback === 'down') s.down++;
      if (d.status === 'andon') s.andons++;
    }
    return s;
  }

  async prune(days: number, now = Date.now()): Promise<number> {
    return (await this.col.deleteMany({ createdAt: { $lt: new Date(now - days * 86_400_000) } })).deletedCount;
  }
}

export class AuditRepo {
  constructor(private readonly store: DeckStore) {}
  private get col() { return this.store.collection('deck_office_audit') as unknown as Collection<Document>; }

  async append(e: Omit<AuditEvent, '_id' | 'at'> & { at?: Date }): Promise<void> {
    await this.col.insertOne({ _id: newId(), ...strip({ ...e, at: e.at ?? new Date(), detail: e.detail.slice(0, 500) }) } as unknown as Document);
  }

  async recent(limit: number, agentId?: string): Promise<AuditEvent[]> {
    const filter: Document = agentId ? { agentId } : {};
    return (await this.col.find(filter).sort({ at: -1 }).limit(limit).toArray()) as unknown as AuditEvent[];
  }

  async prune(days: number, now = Date.now()): Promise<number> {
    return (await this.col.deleteMany({ at: { $lt: new Date(now - days * 86_400_000) } })).deletedCount;
  }
}

export class NeedsRepo {
  constructor(private readonly store: DeckStore) {}
  private get col() { return this.store.collection('deck_office_needs') as unknown as Collection<Document>; }

  async create(item: Omit<NeedsItem, '_id' | 'status' | 'createdAt'> & { createdAt?: Date }): Promise<NeedsItem> {
    const doc = { _id: newId(), ...strip(item), status: 'open', createdAt: item.createdAt ?? new Date() } as NeedsItem;
    await this.col.insertOne(doc as unknown as Document);
    return doc;
  }

  /** 'open' → open items; 'resolved' → done and dismissed. */
  async list(status: 'open' | 'resolved', limit = 200): Promise<NeedsItem[]> {
    const filter: Document = status === 'open' ? { status: 'open' } : { status: { $in: ['done', 'dismissed'] } };
    return (await this.col.find(filter).sort({ createdAt: -1 }).limit(limit).toArray()) as unknown as NeedsItem[];
  }

  /** Resolves an OPEN item only; null when it does not exist or was already resolved. */
  async resolve(id: string, resolution: 'done' | 'dismissed'): Promise<NeedsItem | null> {
    const r = await this.col.findOneAndUpdate(
      { _id: id, status: 'open' } as Document,
      { $set: { status: resolution, resolution, resolvedAt: new Date() } },
      { returnDocument: 'after' },
    );
    return r as unknown as NeedsItem | null;
  }
}

export class StateRepo {
  constructor(private readonly store: DeckStore) {}
  private get col() { return this.store.collection('deck_office_state') as unknown as Collection<Document>; }

  async get<T>(key: string): Promise<T | undefined> {
    const d = await this.col.findOne({ _id: key } as Document);
    return d ? (d.value as T) : undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.col.updateOne({ _id: key } as Document, { $set: { value, updatedAt: new Date() } }, { upsert: true });
  }

  /** Records that an event (kind+id) was handled, so it never starts the same work twice. */
  async markSeen(key: string, now = new Date()): Promise<void> {
    await this.col.updateOne({ _id: `seen:${key}` } as Document, { $set: { group: 'event-seen', updatedAt: now } }, { upsert: true });
  }

  async wasSeen(key: string): Promise<boolean> {
    return !!(await this.col.findOne({ _id: `seen:${key}` } as Document));
  }

  async pruneSeen(days: number, now = Date.now()): Promise<number> {
    return (await this.col.deleteMany({ group: 'event-seen', updatedAt: { $lt: new Date(now - days * 86_400_000) } })).deletedCount;
  }
}
