import { describe, expect, it } from 'vitest';
import { ObjectId, type Document } from 'mongodb';
import { SqliteDatabase } from './sqlite-store.js';
import { migrateToSqlite, type MigrationSource } from './migrate-mongo.js';

const fake = (data: Record<string, Document[]>): MigrationSource => ({
  names: async () => Object.keys(data),
  read: async n => data[n] ?? [],
});

describe('migrateToSqlite', () => {
  const oid = new ObjectId();
  const when = new Date('2026-11-16T10:00:00Z');
  const data = () => fake({
    deck_runs: [{ _id: oid, kind: 'review', startedAt: when }],
    painel_prs: [{ _id: 'a', title: 'old name' }],
    not_ours: [{ _id: 'x' }],
  });

  it('dry run writes nothing', async () => {
    const db = new SqliteDatabase(':memory:');
    const r = await migrateToSqlite(data(), db, { apply: false });
    expect(r.find(x => x.name === 'deck_runs')).toMatchObject({ from: 1, toInsert: 1, inserted: 0 });
    expect(await db.collection('deck_runs').countDocuments()).toBe(0);
  });

  it('apply inserts, preserves ObjectId and Date, and a second apply inserts 0', async () => {
    const db = new SqliteDatabase(':memory:');
    await migrateToSqlite(data(), db, { apply: true });
    const doc = await db.collection('deck_runs').findOne({});
    expect(doc!._id).toBeInstanceOf(ObjectId);
    expect((doc!._id as ObjectId).toHexString()).toBe(oid.toHexString());
    expect(doc!.startedAt).toBeInstanceOf(Date);
    expect((doc!.startedAt as Date).toISOString()).toBe(when.toISOString());
    const again = await migrateToSqlite(data(), db, { apply: true });
    expect(again.reduce((n, x) => n + x.inserted, 0)).toBe(0);
    expect(again.find(x => x.name === 'deck_runs')).toMatchObject({ existing: 1, toInsert: 0 });
  });

  it('reads the old name when the new one is absent, and ignores collections outside the allowlist', async () => {
    const db = new SqliteDatabase(':memory:');
    const r = await migrateToSqlite(data(), db, { apply: true });
    expect(r.find(x => x.name === 'deck_prs')).toMatchObject({ source: 'painel_prs', inserted: 1 });
    expect(r.some(x => x.name === 'not_ours' || x.source === 'not_ours')).toBe(false);
  });

  it('prefers the new name when both exist and never updates existing documents', async () => {
    const db = new SqliteDatabase(':memory:');
    await db.collection('deck_prs').insertOne({ _id: 'a', title: 'kept' });
    const src = fake({ deck_prs: [{ _id: 'a', title: 'changed' }, { _id: 'b' }], painel_prs: [{ _id: 'z' }] });
    const r = await migrateToSqlite(src, db, { apply: true });
    expect(r.find(x => x.name === 'deck_prs')).toMatchObject({ source: 'deck_prs', inserted: 1 });
    expect((await db.collection('deck_prs').findOne({ _id: 'a' }))!.title).toBe('kept');
  });
});
