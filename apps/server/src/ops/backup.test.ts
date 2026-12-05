import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import { DeckStore } from '../store/store.js';
import { backupFileName, BackupService, rotateBackups, runBackup } from './backup.js';

const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-backup-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const fileStore = async (dir: string) => {
  const sqliteFile = path.join(dir, 'data.db');
  const store = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile });
  await store.connect();
  await store.collection('deck_office_state').insertOne({ _id: 'k', value: 42 } as never);
  return { store, sqliteFile };
};
const noop = () => undefined;
const log = { warn: noop, info: noop };

describe('backupFileName', () => {
  it('is sortable and in UTC', () => {
    expect(backupFileName(new Date('2026-03-04T05:06:07Z'))).toBe('tldeck-20260304-0506.db');
  });
});

describe('rotateBackups', () => {
  it('keeps the newest N and ignores other files', () => {
    const d = tmp();
    const names = ['tldeck-20260101-0000.db', 'tldeck-20260102-0000.db', 'tldeck-20260103-0000.db', 'tldeck-20260104-0000.db'];
    for (const n of [...names, 'notes.txt', 'data.db']) fs.writeFileSync(path.join(d, n), 'x');
    expect(rotateBackups(d, 2)).toEqual(names.slice(0, 2));
    expect(fs.readdirSync(d).sort()).toEqual(['data.db', 'notes.txt', ...names.slice(2)].sort());
  });
});

describe('runBackup', () => {
  it('writes a readable copy of a real SQLite file and rotates', async () => {
    const d = tmp();
    const { store } = await fileStore(d);
    const out = path.join(d, 'bk');
    const written: string[] = [];
    for (let i = 0; i < 4; i++) written.push(runBackup(store, out, 2, new Date(Date.UTC(2026, 0, 1, i)))!);
    expect(fs.readdirSync(out).sort()).toEqual(written.slice(2).map(f => path.basename(f)));

    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (f: string) => { prepare(s: string): { all(): Array<{ doc: string }> }; close(): void } };
    const copy = new DatabaseSync(written[3]!);
    expect(copy.prepare('SELECT doc FROM "deck_office_state"').all()[0]!.doc).toContain('42');
    copy.close();
    await store.close();
  });

  it('does not overwrite a backup of the same minute and skips non-SQLite stores', async () => {
    const d = tmp();
    const { store } = await fileStore(d);
    const at = new Date('2026-01-01T00:00:00Z');
    expect(runBackup(store, path.join(d, 'bk'), 5, at)).toBeTruthy();
    expect(runBackup(store, path.join(d, 'bk'), 5, at)).toBeUndefined();
    await store.close();
    const none = new DeckStore({ uri: undefined, dbName: undefined, legacyPr: undefined, storage: 'none' });
    expect(runBackup(none, path.join(d, 'bk2'), 5)).toBeUndefined();
  });

  it('refuses a path with quotes', async () => {
    const d = tmp();
    const { store } = await fileStore(d);
    expect(() => runBackup(store, path.join(d, "it's"), 5)).toThrow(/quotes/);
    await store.close();
  });
});

describe('BackupService', () => {
  it('is inactive without a folder or with an in-memory database', async () => {
    const d = tmp();
    const none = parseConfig({ AGENT_BOARD_DB: path.join(d, 'x.db') } as NodeJS.ProcessEnv);
    expect(new BackupService(none, new DeckStore(none.mongo), log).active).toBe(false);
    const mem = parseConfig({ STORAGE: 'sqlite', AGENT_BOARD_DB: ':memory:', TLDECK_BACKUP_DIR: path.join(d, 'bk') } as NodeJS.ProcessEnv);
    expect(new BackupService(mem, new DeckStore(mem.mongo), log).active).toBe(false);
  });

  it('once() backs up with the configured folder and keep, and never throws', async () => {
    const d = tmp();
    const cfg = parseConfig({ STORAGE: 'sqlite', AGENT_BOARD_DB: path.join(d, 'data.db'), TLDECK_BACKUP_DIR: path.join(d, 'bk'), TLDECK_BACKUP_KEEP: '1' } as NodeJS.ProcessEnv);
    const store = new DeckStore(cfg.mongo);
    const svc = new BackupService(cfg, store, log);
    expect(svc.active).toBe(true);
    const file = await svc.once();
    expect(file && fs.existsSync(file)).toBe(true);
    await store.close();

    const warns: string[] = [];
    const broken = new BackupService({ ...cfg, ops: { ...cfg.ops, backupDir: path.join(d, 'data.db', 'sub') } }, new DeckStore(cfg.mongo), { warn: (_o, m) => { warns.push(String(m)); }, info: noop });
    expect(await broken.once()).toBeUndefined();
    expect(warns).toEqual(['backup failed']);
  });
});
