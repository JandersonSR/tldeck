#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, HELP } from './cli-args.mjs';

const pkgRoot = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));

const fail = (msg) => { console.error(msg); process.exit(1); };

// engines is ">=X.Y"; compare major/minor only.
const min = /(\d+)\.(\d+)/.exec(pkg.engines?.node ?? '');
if (min) {
  const [maj, mnr] = process.versions.node.split('.').map(Number);
  if (maj < Number(min[1]) || (maj === Number(min[1]) && mnr < Number(min[2]))) {
    fail(`tldeck needs Node ${pkg.engines.node}; found ${process.versions.node}.`);
  }
}

let args;
try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message + '\n'); console.error(HELP); process.exit(2); }

if (args.cmd === 'version') { console.log(pkg.version); process.exit(0); }
if (args.cmd === 'help') { console.log(HELP); process.exit(0); }

process.env.TLDECK_CONFIG_ROOT ??= path.resolve(args.configRoot ?? process.cwd());
if (args.envFile) {
  try { process.loadEnvFile(args.envFile); } catch (e) { fail(`Cannot load env file ${args.envFile}: ${e.code ?? e.message}`); }
}

const serverEntry = path.join(pkgRoot, 'apps/server/dist/index.js');
const webEntry = path.join(pkgRoot, 'apps/web/dist/index.html');
if (!fs.existsSync(serverEntry) || !fs.existsSync(webEntry)) {
  fail('Build output not found. Run "npm run build" first.');
}

if (args.cmd === 'doctor') {
  if (args.online && !process.argv.includes('--online')) process.argv.push('--online');
  await import(pathToFileURL(path.join(pkgRoot, 'apps/server/dist/cli/doctor.js')).href);
} else {
  if (args.cmd === 'demo') process.env.DEMO = '1';
  await import(pathToFileURL(serverEntry).href);
}
