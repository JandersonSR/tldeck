import { loadDotEnv, parseConfig } from './config.js';

loadDotEnv(); // before loading v2's lib/store.js (reads AGENT_BOARD_DIR on import)

const { buildApp } = await import('./app.js');
const { HOST } = await import('./http/security.js');
const { DeckStore } = await import('./store/store.js');

const { nodeCheck, rootEngines, runDoctor } = await import('./doctor/checks.js');

const config = parseConfig();
const node = nodeCheck(rootEngines(), process.version);
if (node.state === 'error' && config.mongo.storage === 'sqlite') {
  console.error(`${node.detail} (${node.hint ?? ''})`);
  process.exit(1);
}
const store = new DeckStore(config.mongo);
const app = await buildApp({ config, store, startSync: true });

// Mongo is optional to start: the blocks that depend on it show their state on screen.
store.connect().then(() => {
  const r = store.renameReport;
  if (r.renamed.length) app.log.info({ renamed: r.renamed }, 'renamed collections to the new names');
  if (r.conflicts.length) app.log.warn({ conflicts: r.conflicts }, 'old and new collections both hold data; the old ones were left untouched');
}).catch(() => app.log.warn({ mongo: store.status }, 'storage unavailable'));

// SIGTERM (systemd, docker stop): app.close() waits for the office to put running work back in the queue.
let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await app.close();
  await store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: HOST, port: config.port });
app.log.info(`TLDeck at http://localhost:${config.port}`);

// Offline self-check: only warns, never blocks.
runDoctor(config).then(checks => {
  for (const c of checks) if (c.state === 'warn' || c.state === 'error') app.log.warn({ check: c.id, state: c.state }, `${c.label}: ${c.detail}`);
}).catch(() => { /* the doctor never breaks the server */ });
