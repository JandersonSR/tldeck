// One-off copy of the deck's collections from MongoDB into the local SQLite file.
// Reads Mongo only; only inserts documents missing in SQLite (never updates or deletes).
// Usage: npm run migrate:mongo-to-sqlite            (dry run, writes nothing)
//        npm run migrate:mongo-to-sqlite -- --apply [--file <path>]
import { loadDotEnv, parseConfig } from '../config.js';
import { SqliteDatabase } from '../store/sqlite-store.js';
import { migrateToSqlite, mongoSource } from '../store/migrate-mongo.js';

loadDotEnv();
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const fileIdx = args.indexOf('--file');
const config = parseConfig();
const { uri, dbName } = config.mongo;
if (!uri || !dbName) { console.error('Set MONGO_URI or MONGO_DATABASE_*'); process.exit(1); }
const file = (fileIdx >= 0 ? args[fileIdx + 1] : undefined) ?? config.mongo.sqliteFile;
if (!file) { console.error('No SQLite file: pass --file <path>'); process.exit(1); }

if (apply) {
  const alive = await fetch(`http://127.0.0.1:${config.port}/api/health`, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);
  if (alive) { console.error('The deck is running: stop the deck first, then run with --apply.'); process.exit(1); }
}

const src = mongoSource(uri, dbName);
let target: SqliteDatabase | undefined;
try {
  target = new SqliteDatabase(file);
  const reports = await migrateToSqlite(src, target, { apply });
  console.log(`target: ${file}`);
  console.table(reports);
  const total = reports.reduce((n, r) => n + (apply ? r.inserted : r.toInsert), 0);
  console.log(apply ? `Inserted ${total} documents.` : `Dry run: ${total} documents would be inserted. Run with --apply to write.`);
} catch (e) {
  const err = e as { codeName?: string; name?: string };
  console.error(`Migration failed: ${err.codeName ?? err.name ?? 'error'}`);
  process.exitCode = 1;
} finally {
  await src.close().catch(() => undefined);
  target?.close();
}
