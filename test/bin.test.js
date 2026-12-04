const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const pkg = require('../package.json');
const load = () => import('../bin/cli-args.mjs');

test('parseArgs: defaults to start', async () => {
  const { parseArgs } = await load();
  assert.deepEqual(parseArgs([]), { cmd: 'start', online: false });
});

test('parseArgs: every command', async () => {
  const { parseArgs } = await load();
  for (const c of ['start', 'doctor', 'demo', 'version', 'help']) assert.equal(parseArgs([c]).cmd, c);
  assert.equal(parseArgs(['-v']).cmd, 'version');
  assert.equal(parseArgs(['-h']).cmd, 'help');
});

test('parseArgs: options', async () => {
  const { parseArgs } = await load();
  const a = parseArgs(['doctor', '--online', '--env', 'x.env', '--config-root', '/cfg']);
  assert.deepEqual(a, { cmd: 'doctor', online: true, envFile: 'x.env', configRoot: '/cfg' });
});

test('parseArgs: unknown flag, unknown command and missing value are errors', async () => {
  const { parseArgs } = await load();
  assert.throws(() => parseArgs(['--nope']), /Unknown flag/);
  assert.throws(() => parseArgs(['bogus']), /Unknown command/);
  assert.throws(() => parseArgs(['--env']), /Missing value/);
  assert.throws(() => parseArgs(['--env', '--online']), /Missing value/);
  assert.throws(() => parseArgs(['start', 'doctor']), /extra command/);
});

test('bin: --version prints the package version', () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'bin', 'tldeck.mjs'), '--version'], { encoding: 'utf8' });
  assert.equal(out.trim(), pkg.version);
});
