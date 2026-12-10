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

  it('office without an owner is an error', async () => {
    const checks = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') }), { env: {} });
    expect(find(checks, 'office-owner')?.state).toBe('error');
    expect(summarize(checks).error).toBeGreaterThan(0);
  });

  it('no-llm-trace: off when empty, warn when empty with the office on, ok with patterns', async () => {
    expect(find(await runDoctor(cfgOf({}), { env: {} }), 'no-llm-trace')?.state).toBe('off');
    const on = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') }), { env: {} });
    expect(find(on, 'no-llm-trace')?.state).toBe('warn');
    const set = find(await runDoctor(cfgOf({ NO_LLM_TRACE_REPOS: '*x*,api-y' }), { env: {} }), 'no-llm-trace')!;
    expect(set.state).toBe('ok');
    expect(set.detail).toContain('2 pattern');
  });

  it('office-output: error when the folder is inside a git repository', async () => {
    const repo = tmp();
    fs.mkdirSync(path.join(repo, '.git'));
    const base = { OFFICE_ENABLED: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') };
    const bad = find(await runDoctor(cfgOf({ ...base, OFFICE_OUTPUT_DIR: path.join(repo, 'out') }), { env: {} }), 'office-output')!;
    expect(bad.state).toBe('error');
    expect(bad.hint).toContain('OFFICE_OUTPUT_DIR');
    expect(find(await runDoctor(cfgOf({ ...base, OFFICE_OUTPUT_DIR: path.join(tmp(), 'out') }), { env: {} }), 'office-output')?.state).toBe('ok');
  });

  it('invalid mcp.json is an error', async () => {
    const dir = tmp();
    const mcp = path.join(dir, 'mcp.json');
    fs.writeFileSync(mcp, '{ not json');
    const checks = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_OWNER_CHAT_USER_ID: '1', OFFICE_AGENTS_DIR: dir, OFFICE_MCP_CONFIG: mcp }), { env: {} });
    expect(find(checks, 'office-mcp')?.state).toBe('error');
  });
});

describe('runDoctor (R3 checks)', () => {
  const catalogFile = (content: string) => { const f = path.join(tmp(), 'catalog.json'); fs.writeFileSync(f, content); return f; };
  const svc = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, repos: [`org/${id}`], owner: { team: 'platform' }, ...extra });

  it('catalog: off, error, warn and ok', async () => {
    expect(find(await runDoctor(cfgOf({}), { env: {} }), 'catalog')?.state).toBe('off');
    expect(find(await runDoctor(cfgOf({ CATALOG_FILE: path.join(tmp(), 'missing.json') }), { env: {} }), 'catalog')?.state).toBe('error');
    expect(find(await runDoctor(cfgOf({ CATALOG_FILE: catalogFile('{ nope') }), { env: {} }), 'catalog')?.state).toBe('error');
    const warn = catalogFile(JSON.stringify({ services: [svc('a', { dependsOn: ['b'] }), svc('b', { dependsOn: ['a'] })] }));
    expect(find(await runDoctor(cfgOf({ CATALOG_FILE: warn }), { env: {} }), 'catalog')?.state).toBe('warn');
    const ok = catalogFile(JSON.stringify({ services: [svc('a'), svc('b')] }));
    const c = find(await runDoctor(cfgOf({ CATALOG_FILE: ok }), { env: {} }), 'catalog')!;
    expect(c.state).toBe('ok');
    expect(c.detail).toBe('2 services, 2 repos');
  });

  it('deps: off without GitHub, ok with it', async () => {
    expect(find(await runDoctor(cfgOf({}), { env: {} }), 'deps')?.state).toBe('off');
    const d = find(await runDoctor(cfgOf({ GITHUB_TOKEN: 'ghp_FICTIONALTOKEN1234567890' }), { env: {} }), 'deps')!;
    expect(d.state).toBe('ok');
    expect(d.detail).toContain('read-only');
  });

  it('finops: off, warn without a provider, ok listing providers (no values)', async () => {
    expect(find(await runDoctor(cfgOf({}), { env: {} }), 'finops')?.state).toBe('off');
    expect(find(await runDoctor(cfgOf({ FINOPS_CLOUD_BILLING: 'on' }), { env: {} }), 'finops')?.state).toBe('warn');
    const checks = await runDoctor(cfgOf({ FINOPS_CLOUD_BILLING: 'on', DIGITALOCEAN_TOKEN: 'do-secret-token', HEROKU_API_KEY: 'heroku-secret' }), { env: {} });
    const f = find(checks, 'finops')!;
    expect(f.state).toBe('ok');
    expect(f.detail).toContain('digitalocean');
    expect(f.detail).toContain('heroku (manual only)');
    expect(JSON.stringify(checks)).not.toContain('do-secret-token');
  });

  it('approvals: off, error, warn and ok', async () => {
    const office = { OFFICE_ENABLED: '1', OFFICE_OWNER_CHAT_USER_ID: '1', OFFICE_AGENTS_DIR: tmp(), OFFICE_MCP_CONFIG: path.join(tmp(), 'mcp.json') };
    expect(find(await runDoctor(cfgOf({}), { env: {} }), 'approvals')?.state).toBe('off');
    expect(find(await runDoctor(cfgOf({ OFFICE_APPROVALS: 'on' }), { env: {} }), 'approvals')?.state).toBe('error');
    expect(find(await runDoctor(cfgOf({ ...office, OFFICE_APPROVALS: 'on' }), { env: {} }), 'approvals')?.state).toBe('error');
    expect(find(await runDoctor(cfgOf({ ...office, OFFICE_APPROVALS: 'on', OFFICE_APPROVALS_CHANNEL_ID: 'C9', OFFICE_CHANNELS: 'support=C9' }), { env: {} }), 'approvals')?.state).toBe('warn');
    expect(find(await runDoctor(cfgOf({ ...office, OFFICE_APPROVALS: 'on', OFFICE_APPROVALS_CHANNEL_ID: 'C9', OFFICE_CHANNELS: 'support=C1' }), { env: {} }), 'approvals')?.state).toBe('ok');
  });

  it('container: only with TLDECK_IN_CONTAINER=1, warns without a token', async () => {
    expect(find(await runDoctor(cfgOf({}), { env: {} }), 'container')).toBeUndefined();
    expect(find(await runDoctor(cfgOf({}), { env: { TLDECK_IN_CONTAINER: '1' } }), 'container')?.state).toBe('warn');
    expect(find(await runDoctor(cfgOf({ GITHUB_TOKEN: 'ghp_FICTIONALTOKEN1234567890' }), { env: { TLDECK_IN_CONTAINER: '1' } }), 'container')?.state).toBe('ok');
  });
});
