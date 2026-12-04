// One-off copy of the deck's own collections from MongoDB into the local SQLite file.
// Reads Mongo only (never connects through DeckStore: that would rename collections and create indexes there)
// and never updates or deletes anything in the target: it only inserts documents whose _id is missing.
import { MongoClient, ObjectId, ReadPreference, type Document } from 'mongodb';
import { OWN_COLLECTIONS, RENAMED_COLLECTIONS } from './store.js';
import type { SqliteDatabase } from './sqlite-store.js';

export interface MigrationSource { names(): Promise<string[]>; read(name: string): Promise<Document[]> }
export interface CollectionReport { name: string; from: number; source: string; existing: number; toInsert: number; inserted: number }

const idKey = (id: unknown) => (id instanceof ObjectId ? id.toHexString() : String(id));
const OLD_NAME = new Map(Object.entries(RENAMED_COLLECTIONS).map(([old, now]) => [now as string, old]));

export async function migrateToSqlite(src: MigrationSource, target: SqliteDatabase, opts: { apply: boolean }): Promise<CollectionReport[]> {
  const available = new Set(await src.names());
  const reports: CollectionReport[] = [];
  for (const name of OWN_COLLECTIONS) {
    const old = OLD_NAME.get(name);
    const source = available.has(name) ? name : old && available.has(old) ? old : undefined;
    if (!source) { reports.push({ name, from: 0, source: '-', existing: 0, toInsert: 0, inserted: 0 }); continue; }
    const docs = await src.read(source);
    const col = target.collection(name);
    const existing = new Set((await col.find({}, { projection: { _id: 1 } }).toArray()).map(d => idKey(d._id)));
    const missing = docs.filter(d => d._id !== undefined && !existing.has(idKey(d._id)));
    let inserted = 0;
    if (opts.apply) for (const d of missing) { await col.insertOne(d); inserted++; }
    reports.push({ name, from: docs.length, source, existing: existing.size, toInsert: missing.length, inserted });
  }
  return reports;
}

/** Read-only MongoDB source. Only the names listed in OWN_COLLECTIONS / RENAMED_COLLECTIONS are ever read. */
export function mongoSource(uri: string, dbName: string): MigrationSource & { close(): Promise<void> } {
  const client = new MongoClient(uri, { readPreference: ReadPreference.secondaryPreferred, serverSelectionTimeoutMS: 8000 });
  let connected: Promise<unknown> | undefined;
  const db = async () => { await (connected ??= client.connect()); return client.db(dbName); };
  return {
    async names() { return (await (await db()).listCollections({}, { nameOnly: true }).toArray()).map(c => c.name); },
    async read(name) { return (await db()).collection(name).find({}).toArray(); },
    close: () => client.close(),
  };
}
