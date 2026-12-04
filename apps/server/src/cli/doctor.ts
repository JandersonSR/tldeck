// Prints the state of the local setup. Never prints secret values.
// Usage: npm run doctor            (offline)
//      npm run doctor -- --online (also validates the GitHub and Discord tokens)
import { loadDotEnv, parseConfig } from '../config.js';
import { runDoctor, summarize } from '../doctor/checks.js';

loadDotEnv();
const checks = await runDoctor(parseConfig(), { online: process.argv.includes('--online') });
for (const c of checks) console.log(`[${c.state}] ${c.label} — ${c.detail}${c.hint ? ` (${c.hint})` : ''}`);
const s = summarize(checks);
console.log(`\n${s.ok} ok · ${s.warn} warn · ${s.off} off · ${s.error} error`);
process.exit(s.error ? 1 : 0);
