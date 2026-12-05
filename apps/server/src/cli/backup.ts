// One-off backup of the SQLite database into TLDECK_BACKUP_DIR (same rotation as the server).
// Usage: npm run backup
import { loadDotEnv, parseConfig } from '../config.js';

loadDotEnv();
const config = parseConfig();
const { DeckStore } = await import('../store/store.js');
const { BackupService } = await import('../ops/backup.js');

const store = new DeckStore(config.mongo);
const svc = new BackupService(config, store, { warn: (_o: object, m?: string) => console.error(m), info: () => undefined });
if (!svc.active) {
  console.error('Backup needs TLDECK_BACKUP_DIR and SQLite file storage.');
  process.exit(1);
}
const file = await svc.once();
await store.close();
console.log(file ? `Backup written: ${file}` : 'No backup written.');
process.exit(file ? 0 : 1);
