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

  it('invalid mcp.json is an error', async () => {
    const dir = tmp();
    const mcp = path.join(dir, 'mcp.json');
    fs.writeFileSync(mcp, '{ not json');
    const checks = await runDoctor(cfgOf({ OFFICE_ENABLED: '1', OFFICE_OWNER_CHAT_USER_ID: '1', OFFICE_AGENTS_DIR: dir, OFFICE_MCP_CONFIG: mcp }), { env: {} });
    expect(find(checks, 'office-mcp')?.state).toBe('error');
  });
});
