import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseConfig } from '../config.js';
import { nodeCheck, runDoctor, satisfiesMin, summarize } from './checks.js';

const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const cfgOf = (env: Record<string, string>) => parseConfig({ AGENT_BOARD_DB: path.join(tmp(), 'data.db'), ...env } as NodeJS.ProcessEnv);
const find = (checks: Awaited<ReturnType<typeof runDoctor>>, id: string) => checks.find(c => c.id === id);

describe('satisfiesMin', () => {
  it('compares versions against >=', () => {
    expect(satisfiesMin('v22.13.0', '>=22.13')).toBe(true);
    expect(satisfiesMin('v22.12.9', '>=22.13')).toBe(false);
    expect(satisfiesMin('v26.0.0', '>=22.13')).toBe(true);
    expect(satisfiesMin('v20.11.1', '>=22.13')).toBe(false);
  });
});

describe('runDoctor', () => {
  it('Node 20 is an error', async () => {
    expect(nodeCheck('>=22.13', 'v20.11.1').state).toBe('error');
    const checks = await runDoctor(cfgOf({}), { nodeVersion: 'v20.11.1', env: {} });
    expect(find(checks, 'node')?.state).toBe('error');
  });

  it('never exposes token values', async () => {
    const secret = 'ghp_FICTIONALTOKEN1234567890';
    const checks = await runDoctor(cfgOf({ GITHUB_TOKEN: secret, PANEL_READ_TOKEN: 'panel-secret-xyz' }), { env: {} });
    const json = JSON.stringify(checks);
    expect(json).not.toContain(secret);
    expect(json).not.toContain('panel-secret-xyz');
    expect(find(checks, 'github')?.detail).toContain('classic');
  });

  it('warns when sqlite is used with a Mongo URI configured', async () => {
    const checks = await runDoctor(cfgOf({ MONGO_URI: 'mongodb://user:pw@example.invalid/db' }), { env: {} });
    const s = find(checks, 'storage')!;
    expect(s.state).toBe('warn');
    expect(s.hint).toContain('migrate:mongo-to-sqlite');
    expect(JSON.stringify(checks)).not.toContain('pw@');
  });

  it('office off when disabled', async () => {
    expect(find(await runDoctor(cfgOf({}), { env: {} }), 'office')?.state).toBe('off');
  });

  it('warns when the gateway is set but the office is off, or DM approvals lack the gateway', async () => {
    expect(find(await runDoctor(cfgOf({ OFFICE_GATEWAY: '1' }), { env: {} }), 'office-gateway')?.state).toBe('warn');
    const dm = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_DM_APPROVALS: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') }), { env: {} });
    expect(find(dm, 'office-dm')?.state).toBe('warn');
    const ok = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_GATEWAY: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') }), { env: {} });
    expect(find(ok, 'office-gateway')?.state).toBe('ok');
  });

  it('checks webhook port/secret consistency without printing the secret', async () => {
    const base = { OFFICE_ENABLED: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') };
    const run = (env: Record<string, string>) => runDoctor(cfgOf({ ...base, ...env }), { env: {} });
    expect(find(await run({}), 'office-webhook')).toBeUndefined();
    expect(find(await run({ OFFICE_WEBHOOK_PORT: '9911' }), 'office-webhook')?.state).toBe('error');
    expect(find(await run({ OFFICE_WEBHOOK_SECRET: 'long-enough-secret-value' }), 'office-webhook')?.state).toBe('warn');
    expect(find(await run({ OFFICE_WEBHOOK_PORT: '9911', OFFICE_WEBHOOK_SECRET: 'short' }), 'office-webhook')?.state).toBe('warn');
    expect(find(await run({ OFFICE_WEBHOOK_PORT: '9999', OFFICE_WEBHOOK_SECRET: 'long-enough-secret-value' }), 'office-webhook')?.state).toBe('error'); // same as the deck port
    const noCard = await run({ OFFICE_WEBHOOK_PORT: '9911', OFFICE_WEBHOOK_SECRET: 'long-enough-secret-value' });
    expect(find(noCard, 'office-webhook')?.state).toBe('warn');
    expect(JSON.stringify(noCard)).not.toContain('long-enough-secret-value');
    expect(find(await runDoctor(cfgOf({ OFFICE_WEBHOOK_PORT: '9911' }), { env: {} }), 'office-webhook')?.state).toBe('warn'); // office off
  });

  it('with a webhook card the listener check is ok, and a schedule without a configured channel is an error', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'a.md'), `---
id: bot-a
nome: A
cargo: Role
nivel: estagiario
objetivo_continuo: Do things
gatilhos:
  canais: [support]
  agenda:
    - cron: "0 9 * * 1-5"
      pedido: "Summarize."
  eventos:
    - evento: webhook:ci
      pedido: "Check."
---
Body`);
    const env = { OFFICE_ENABLED: '1', OFFICE_AGENTS_DIR: dir, OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json'), OFFICE_WEBHOOK_PORT: '9911', OFFICE_WEBHOOK_SECRET: 'long-enough-secret-value' };
    const ok = await runDoctor(cfgOf({ ...env, OFFICE_CHANNELS: 'support=C1' }), { env: {} });
    expect(find(ok, 'office-webhook')?.state).toBe('ok');
    expect(find(ok, 'office-auto')?.detail).toBe('1 schedule(s), 1 event trigger(s)');
    expect(find(ok, 'office-auto-channel')).toBeUndefined();
    const lost = await runDoctor(cfgOf({ ...env, OFFICE_CHANNELS: 'watch=C2' }), { env: {} });
    expect(find(lost, 'office-auto-channel')).toMatchObject({ state: 'error' });
  });

  it('office without an owner is an error', async () => {
    const checks = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') }), { env: {} });
    expect(find(checks, 'office-owner')?.state).toBe('error');
    expect(summarize(checks).error).toBeGreaterThan(0);
  });

  it('invalid mcp.json is an error', async () => {
    const dir = tmp();
    const mcp = path.join(dir, 'mcp.json');
    fs.writeFileSync(mcp, '{ not json');
    const checks = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_OWNER_CHAT_USER_ID: '1', OFFICE_AGENTS_DIR: dir, OFFICE_MCP_CONFIG: mcp }), { env: {} });
    expect(find(checks, 'office-mcp')?.state).toBe('error');
  });
});

describe('always-on checks', () => {
  it('heartbeat and backups are off when unset', async () => {
    const checks = await runDoctor(cfgOf({}), { env: {} });
    expect(find(checks, 'heartbeat')?.state).toBe('off');
    expect(find(checks, 'backup')?.state).toBe('off');
  });

  it('validates the heartbeat URL without printing it', async () => {
    const good = await runDoctor(cfgOf({ TLDECK_HEARTBEAT_URL: 'https://push.example.com/secret-abc' }), { env: {} });
    expect(find(good, 'heartbeat')?.state).toBe('ok');
    const bad = await runDoctor(cfgOf({ TLDECK_HEARTBEAT_URL: 'http://push.example.com/secret-abc' }), { env: {} });
    expect(find(bad, 'heartbeat')?.state).toBe('error');
    expect(JSON.stringify([good, bad])).not.toContain('secret-abc');
  });

  it('checks that the backup folder is writable', async () => {
    const d = tmp();
    const ok = await runDoctor(cfgOf({ TLDECK_BACKUP_DIR: path.join(d, 'bk') }), { env: {} });
    expect(find(ok, 'backup')?.state).toBe('ok');
    const file = path.join(d, 'file.txt');
    fs.writeFileSync(file, 'x');
    const bad = await runDoctor(cfgOf({ TLDECK_BACKUP_DIR: path.join(file, 'bk') }), { env: {} });
    expect(find(bad, 'backup')?.state).toBe('error');
  });

  it('warns about backups on a non-SQLite store', async () => {
    const cfg = cfgOf({ TLDECK_BACKUP_DIR: tmp(), STORAGE: 'mongo', MONGO_URI: 'mongodb://example.invalid/db' });
    expect(find(await runDoctor(cfg, { env: {} }), 'backup')?.state).toBe('warn');
  });

  it('office headless auth: warns without a terminal, token or credentials; ok with either', async () => {
    const cfg = cfgOf({ OFFICE_ENABLED: '1' });
    const home = tmp();
    expect(find(await runDoctor(cfg, { env: {}, tty: false, home }), 'office-auth')?.state).toBe('warn');
    expect(find(await runDoctor(cfg, { env: {}, tty: true, home }), 'office-auth')).toBeUndefined();
    const withToken = await runDoctor(cfg, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat-fictional-1234' }, tty: false, home });
    expect(find(withToken, 'office-auth')?.state).toBe('ok');
    expect(JSON.stringify(withToken)).not.toContain('fictional-1234');
    fs.mkdirSync(path.join(home, '.claude'));
    fs.writeFileSync(path.join(home, '.claude', '.credentials.json'), '{}');
    expect(find(await runDoctor(cfg, { env: {}, tty: false, home }), 'office-auth')?.state).toBe('ok');
  });

  it('no headless auth check when the office is off or uses the API engine', async () => {
    expect(find(await runDoctor(cfgOf({}), { env: {}, tty: false, home: tmp() }), 'office-auth')).toBeUndefined();
    expect(find(await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_ENGINE: 'api' }), { env: {}, tty: false, home: tmp() }), 'office-auth')).toBeUndefined();
  });
});
