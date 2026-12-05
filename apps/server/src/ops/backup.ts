// Periodic SQLite backups (VACUUM INTO) with rotation. Off unless TLDECK_BACKUP_DIR is set; SQLite file storage only.
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import type { DeckStore } from '../store/store.js';

type Log = { warn: (obj: object, msg?: string) => void; info: (obj: object, msg?: string) => void };
const FILE_RE = /^tldeck-\d{8}-\d{4}\.db$/;

const pad = (n: number) => String(n).padStart(2, '0');
/** tldeck-YYYYMMDD-HHMM.db (UTC, sortable). */
export function backupFileName(at: Date): string {
  return `tldeck-${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}.db`;
}

/** Deletes the oldest backups, keeping the newest `keep`. Only files named like our backups are touched. */
export function rotateBackups(dir: string, keep: number): string[] {
  const files = fs.readdirSync(dir).filter(f => FILE_RE.test(f)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return old;
}

/** One backup plus rotation; returns the file written, or undefined when there is nothing to back up. */
export function runBackup(store: DeckStore, dir: string, keep: number, now = new Date()): string | undefined {
  if (store.kind !== 'sqlite') return undefined;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(path.resolve(dir), backupFileName(now));
  if (fs.existsSync(file)) return undefined; // same minute: VACUUM INTO refuses to overwrite
  store.backup(file);
  rotateBackups(dir, keep);
  return file;
}

export class BackupService {
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly cfg: Config, private readonly store: DeckStore, private readonly log: Log) {}

  get active(): boolean {
    const { storage, sqliteFile } = this.cfg.mongo;
    return !!this.cfg.ops.backupDir && storage === 'sqlite' && !!sqliteFile && sqliteFile !== ':memory:';
  }

  /** Never throws: a failed backup only warns. */
  async once(): Promise<string | undefined> {
    if (!this.active) return undefined;
    try {
      await this.store.connect();
      return runBackup(this.store, this.cfg.ops.backupDir!, this.cfg.ops.backupKeep);
    } catch (e) {
      this.log.warn({ err: (e instanceof Error ? e.message : String(e)).split('\n')[0] }, 'backup failed');
      return undefined;
    }
  }

  start(): void {
    if (!this.active || this.timer) return;
    void this.once();
    this.timer = setInterval(() => void this.once(), this.cfg.ops.backupHours * 3_600_000);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
