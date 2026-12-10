// Doctor: checks the local setup (Node, storage, tokens, office) and reports states, never values.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO_ROOT, type Config } from '../config.js';
import { loadCatalog } from '../catalog/file.js';
import { insideGitTree } from '../agents/worktree.js';
import { loadRoster } from '../office/roster.js';

export type DoctorState = 'ok' | 'warn' | 'off' | 'error';
export interface DoctorCheck { id: string; label: string; state: DoctorState; detail: string; hint?: string }
export interface DoctorOptions { online?: boolean; env?: Record<string, string | undefined>; nodeVersion?: string }

const parseVer = (v: string): number[] => v.replace(/^[^\d]*/, '').split('.').map(n => parseInt(n, 10) || 0);

/** Supports ">=X[.Y[.Z]]" (the only form used in engines). */
export function satisfiesMin(version: string, range: string): boolean {
  const m = /^\s*>=\s*(\d+(?:\.\d+){0,2})\s*$/.exec(range);
  if (!m) return true;
  const have = parseVer(version);
  const want = parseVer(m[1]!);
  for (let i = 0; i < 3; i++) {
    const a = have[i] ?? 0, b = want[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

export function nodeCheck(engines: string | undefined, version: string): DoctorCheck {
  const range = engines ?? '>=22.13';
  const ok = satisfiesMin(version, range);
  return {
    id: 'node', label: 'Node.js', state: ok ? 'ok' : 'error',
    detail: ok ? `${version} (requires ${range})` : `${version} does not satisfy ${range}`,
    ...(ok ? {} : { hint: 'install a newer Node (node:sqlite is required)' }),
  };
}

/** `engines.node` of the root package.json. */
export function rootEngines(): string | undefined {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { engines?: { node?: string } };
    return pkg.engines?.node;
  } catch { return undefined; }
}

function writableDir(dir: string): boolean {
  let d = path.resolve(dir);
  while (!fs.existsSync(d)) {
    const up = path.dirname(d);
    if (up === d) return false;
    d = up;
  }
  try { fs.accessSync(d, fs.constants.W_OK); return fs.statSync(d).isDirectory(); } catch { return false; }
}

function githubKind(token: string): string {
  if (token.startsWith('github_pat_')) return 'fine-grained token';
  if (token.startsWith('ghp_')) return 'classic token';
  return 'token';
}

function tokenCheck(id: string, label: string, present: boolean, kind?: string): DoctorCheck {
  return present
    ? { id, label, state: 'ok', detail: kind ? `set (${kind})` : 'set' }
    : { id, label, state: 'off', detail: 'not set' };
}

async function probe(url: string, headers: Record<string, string>): Promise<{ status: number; headers: Headers }> {
  const r = await fetch(url, { headers: { 'user-agent': 'tldeck-doctor', ...headers }, signal: AbortSignal.timeout(5000) });
  return { status: r.status, headers: r.headers };
}

async function onlineChecks(cfg: Config): Promise<DoctorCheck[]> {
  const out: DoctorCheck[] = [];
  if (cfg.github.token) {
    try {
      const r = await probe('https://api.github.com/user', { authorization: `Bearer ${cfg.github.token}`, accept: 'application/vnd.github+json' });
      const scopes = r.headers.get('x-oauth-scopes');
      out.push(r.status === 200
        ? { id: 'online-github', label: 'GitHub (online)', state: 'ok', detail: scopes !== null ? `valid; scopes: ${scopes || 'none'}` : 'valid (fine-grained: no scopes header)' }
        : { id: 'online-github', label: 'GitHub (online)', state: 'error', detail: `HTTP ${r.status}`, hint: 'check GITHUB_TOKEN' });
    } catch (e) {
      out.push({ id: 'online-github', label: 'GitHub (online)', state: 'warn', detail: `unreachable (${(e as Error).name})` });
    }
  }
  if (cfg.discord.token) {
    try {
      const r = await probe('https://discord.com/api/v10/users/@me', { authorization: `Bot ${cfg.discord.token}` });
      out.push(r.status === 200
        ? { id: 'online-discord', label: 'Discord (online)', state: 'ok', detail: 'bot token valid' }
        : { id: 'online-discord', label: 'Discord (online)', state: 'error', detail: `HTTP ${r.status}`, hint: 'check DISCORD_BOT_TOKEN' });
    } catch (e) {
      out.push({ id: 'online-discord', label: 'Discord (online)', state: 'warn', detail: `unreachable (${(e as Error).name})` });
    }
  }
  return out;
}

function officeChecks(cfg: Config, env: Record<string, string | undefined>): DoctorCheck[] {
  const o = cfg.office;
  if (!o.enabled) return [{ id: 'office', label: 'Office', state: 'off', detail: 'disabled', hint: 'set OFFICE_ENABLED=1 to turn it on' }];
  const out: DoctorCheck[] = [];
  out.push(o.ownerId
    ? { id: 'office-owner', label: 'Office owner', state: 'ok', detail: 'owner chat user id set' }
    : { id: 'office-owner', label: 'Office owner', state: 'error', detail: 'no owner', hint: 'set OFFICE_OWNER_CHAT_USER_ID (or DISCORD_MY_USER_ID)' });
  out.push(cfg.chatProvider === 'discord' && cfg.discord.token
    ? { id: 'office-chat', label: 'Office chat', state: 'ok', detail: 'Discord with bot token' }
    : { id: 'office-chat', label: 'Office chat', state: 'error', detail: 'needs Discord with DISCORD_BOT_TOKEN', hint: 'set CHAT_PROVIDER=discord and DISCORD_BOT_TOKEN' });
  out.push(o.channels.length
    ? { id: 'office-channels', label: 'Office channels', state: 'ok', detail: `${o.channels.length} configured (${o.channels.map(c => c.role).join(', ')})` }
    : { id: 'office-channels', label: 'Office channels', state: 'warn', detail: 'none', hint: 'set OFFICE_CHANNELS=role=channelId;...' });

  out.push(insideGitTree(o.outputDir)
    ? { id: 'office-output', label: 'Office output folder', state: 'error', detail: 'inside a git repository (docs and runbooks must stay private)', hint: 'set OFFICE_OUTPUT_DIR to a folder outside any git repo' }
    : { id: 'office-output', label: 'Office output folder', state: 'ok', detail: 'outside git (docs and runbook cards write here, with a backup before overwriting)' });

  const roster = loadRoster(o.agentsDir, env);
  out.push(roster.cards.length
    ? { id: 'office-roster', label: 'Office roster', state: 'ok', detail: `${roster.cards.length} agent(s): ${roster.cards.map(c => c.id).join(', ')}` }
    : { id: 'office-roster', label: 'Office roster', state: 'warn', detail: 'no agents', hint: `copy a card into ${o.agentsDir}` });
  for (const er of roster.errors) out.push({ id: 'office-card', label: 'Office card', state: 'error', detail: er.error });

  const cited = [...new Set(roster.cards.flatMap(c => Object.keys(c.tools.mcp)))];
  if (!fs.existsSync(o.mcpConfigFile)) {
    out.push(cited.length
      ? { id: 'office-mcp', label: 'Office MCP config', state: 'error', detail: `missing file; cards use: ${cited.join(', ')}`, hint: 'set OFFICE_MCP_CONFIG or create office/local/mcp.json' }
      : { id: 'office-mcp', label: 'Office MCP config', state: 'off', detail: 'no file (no card uses MCP)' });
  } else {
    try {
      const j = JSON.parse(fs.readFileSync(o.mcpConfigFile, 'utf8')) as { mcpServers?: Record<string, unknown> } | null;
      const servers = j && typeof j === 'object' && j.mcpServers && typeof j.mcpServers === 'object' ? Object.keys(j.mcpServers) : null;
      if (!servers) out.push({ id: 'office-mcp', label: 'Office MCP config', state: 'error', detail: 'no "mcpServers" object' });
      else {
        const missing = cited.filter(s => !servers.includes(s));
        out.push(missing.length
          ? { id: 'office-mcp', label: 'Office MCP config', state: 'error', detail: `servers missing for cards: ${missing.join(', ')}` }
          : { id: 'office-mcp', label: 'Office MCP config', state: 'ok', detail: `${servers.length} server(s)` });
      }
    } catch {
      out.push({ id: 'office-mcp', label: 'Office MCP config', state: 'error', detail: 'invalid JSON' });
    }
  }

  if (o.debriefInbox) {
    out.push(fs.existsSync(o.debriefInbox) && writableDir(o.debriefInbox)
      ? { id: 'office-inbox', label: 'Office debrief inbox', state: 'ok', detail: 'exists and writable' }
      : { id: 'office-inbox', label: 'Office debrief inbox', state: 'error', detail: 'missing or not writable', hint: 'create the folder set in OFFICE_DEBRIEF_INBOX' });
  }
  if (o.personaWebhooks.length) {
    const roles = new Set(o.channels.map(c => c.role));
    const unknown = o.personaWebhooks.filter(w => !roles.has(w.role)).map(w => w.role);
    out.push(unknown.length
      ? { id: 'office-webhooks', label: 'Office persona webhooks', state: 'warn', detail: `roles without a channel: ${unknown.join(', ')}` }
      : { id: 'office-webhooks', label: 'Office persona webhooks', state: 'ok', detail: `${o.personaWebhooks.length} configured` });
  }
  return out;
}

function noLlmTraceCheck(cfg: Config): DoctorCheck {
  const n = cfg.noLlmTrace.patterns.length;
  if (n) return { id: 'no-llm-trace', label: 'No-LLM-trace repos', state: 'ok', detail: `${n} pattern(s): tasks there run in a local copy, with no push or PR` };
  return cfg.office.enabled
    ? { id: 'no-llm-trace', label: 'No-LLM-trace repos', state: 'warn', detail: 'empty: no repository is protected from LLM traces', hint: 'set NO_LLM_TRACE_REPOS (comma globs on the repo name)' }
    : { id: 'no-llm-trace', label: 'No-LLM-trace repos', state: 'off', detail: 'empty (NO_LLM_TRACE_REPOS)' };
}

function processSignalChecks(cfg: Config): DoctorCheck[] {
  const out: DoctorCheck[] = [];
  const hasGithub = !!cfg.github.token || !!cfg.github.org;
  out.push(!cfg.merge.enabled
    ? { id: 'merge', label: 'Authorize merge', state: 'off', detail: 'off (MERGE_AUTHORIZE=on turns it on)' }
    : hasGithub
      ? { id: 'merge', label: 'Authorize merge', state: 'ok', detail: `on (method: ${cfg.merge.method})` }
      : { id: 'merge', label: 'Authorize merge', state: 'warn', detail: 'on, but GitHub is not configured', hint: 'set GITHUB_ORG and GITHUB_TOKEN (or log in with gh)' });

  const w = cfg.webhooks;
  if (!w.port) out.push({ id: 'webhooks', label: 'Inbound webhooks', state: 'off', detail: 'off (set WEBHOOKS_PORT to turn it on)' });
  else {
    const secrets = [w.githubSecret, w.secret].filter((s): s is string => !!s);
    out.push(!secrets.length
      ? { id: 'webhooks', label: 'Inbound webhooks', state: 'warn', detail: `port ${w.port} without a secret: every source answers 404`, hint: 'set WEBHOOKS_GITHUB_SECRET and/or WEBHOOKS_SECRET' }
      : secrets.some(s => s.length < 32)
        ? { id: 'webhooks', label: 'Inbound webhooks', state: 'warn', detail: `port ${w.port}, but a secret has fewer than 32 characters`, hint: 'use 32+ random characters' }
        : { id: 'webhooks', label: 'Inbound webhooks', state: 'ok', detail: `127.0.0.1:${w.port}` });
  }

  if (!cfg.slo.file) out.push({ id: 'slo', label: 'SLOs', state: 'off', detail: 'off (set SLO_FILE to turn it on)' });
  else {
    try {
      fs.accessSync(cfg.slo.file, fs.constants.R_OK);
      out.push({ id: 'slo', label: 'SLOs', state: 'ok', detail: 'definitions file readable' });
    } catch {
      out.push({ id: 'slo', label: 'SLOs', state: 'error', detail: 'SLO_FILE is not readable', hint: 'check the path (relative to the repo root)' });
    }
  }
  return out;
}

/** R3 features: catalog, dependency health, FinOps, phone approvals and the container. Never shows values. */
function r3Checks(cfg: Config, env: Record<string, string | undefined>): DoctorCheck[] {
  const out: DoctorCheck[] = [];

  if (!cfg.catalog.file) out.push({ id: 'catalog', label: 'Service catalog', state: 'off', detail: 'off (set CATALOG_FILE to turn it on)' });
  else {
    const r = loadCatalog(cfg.catalog.file);
    out.push(r.error
      ? { id: 'catalog', label: 'Service catalog', state: 'error', detail: r.error, hint: 'fix the file set in CATALOG_FILE (see docs/catalog.example.json)' }
      : r.warnings.length
        ? { id: 'catalog', label: 'Service catalog', state: 'warn', detail: r.warnings.slice(0, 3).join('; ') }
        : { id: 'catalog', label: 'Service catalog', state: 'ok', detail: `${r.catalog!.services.length} services, ${new Set(r.catalog!.services.flatMap(s => s.repos)).size} repos` });
  }

  const hasGithub = !!cfg.github.token || !!cfg.github.org;
  out.push(!hasGithub
    ? { id: 'deps', label: 'Dependency health', state: 'off', detail: 'off (needs GitHub: set GITHUB_ORG and GITHUB_TOKEN)' }
    : { id: 'deps', label: 'Dependency health', state: 'ok', detail: 'read-only; token needs Dependabot alerts: read and Secret scanning alerts: read (fine-grained) or security_events/repo (classic)' });

  const f = cfg.finops;
  const hasBudget = f.aiBudgetUsd !== undefined || f.cloudBudget !== undefined;
  const apiProviders = (['digitalocean', 'azure'] as const).filter(k => !!cfg.infra[k]);
  if (!f.cloudBilling && !hasBudget) out.push({ id: 'finops', label: 'FinOps', state: 'off', detail: 'off (set FINOPS_CLOUD_BILLING=on or a budget to turn it on)' });
  else if (f.cloudBilling && !apiProviders.length && !cfg.infra.heroku) {
    out.push({ id: 'finops', label: 'FinOps', state: 'warn', detail: 'FINOPS_CLOUD_BILLING is on but no infra provider is configured', hint: 'set DIGITALOCEAN_TOKEN or the AZURE_* variables' });
  } else {
    const parts = [...apiProviders, ...(cfg.infra.heroku ? ['heroku (manual only)'] : [])];
    out.push({ id: 'finops', label: 'FinOps', state: 'ok', detail: f.cloudBilling ? `cloud billing on: ${parts.join(', ') || 'none'}` : 'AI cost and budgets only (cloud billing off)' });
  }

  const a = cfg.office.approvals;
  if (!a.enabled) out.push({ id: 'approvals', label: 'Phone approvals', state: 'off', detail: 'off (OFFICE_APPROVALS=on turns it on)' });
  else if (!cfg.office.enabled || !a.channelId) {
    out.push({ id: 'approvals', label: 'Phone approvals', state: 'error', detail: !cfg.office.enabled ? 'needs the office on (OFFICE_ENABLED)' : 'OFFICE_APPROVALS_CHANNEL_ID is not set', hint: 'use a private channel for the approvals' });
  } else if (cfg.office.channels.some(c => c.id === a.channelId)) {
    out.push({ id: 'approvals', label: 'Phone approvals', state: 'warn', detail: 'the approvals channel is also in OFFICE_CHANNELS (the router would read its own messages)', hint: 'use a separate private channel' });
  } else out.push({ id: 'approvals', label: 'Phone approvals', state: 'ok', detail: 'owner reactions on a private channel' });

  if (env.TLDECK_IN_CONTAINER === '1') {
    out.push(!cfg.github.token
      ? { id: 'container', label: 'Container', state: 'warn', detail: 'no GITHUB_TOKEN and no gh CLI in the image; agent runs need the claude CLI on the host', hint: 'set GITHUB_TOKEN' }
      : { id: 'container', label: 'Container', state: 'ok', detail: 'agent runs need the claude CLI on the host' });
  }
  return out;
}

export async function runDoctor(cfg: Config, opts: DoctorOptions = {}): Promise<DoctorCheck[]> {
  const env = opts.env ?? process.env;
  const out: DoctorCheck[] = [nodeCheck(rootEngines(), opts.nodeVersion ?? process.version)];

  try {
    createRequire(import.meta.url)('node:sqlite');
    out.push({ id: 'sqlite', label: 'node:sqlite', state: 'ok', detail: 'available' });
  } catch {
    out.push({ id: 'sqlite', label: 'node:sqlite', state: 'error', detail: 'not available', hint: 'use Node >= 22.13' });
  }

  const storage = cfg.mongo.storage ?? (cfg.mongo.uri ? 'mongo' : 'none');
  if (storage === 'sqlite') {
    const file = cfg.mongo.sqliteFile ?? '';
    if (!file || !writableDir(path.dirname(file))) {
      out.push({ id: 'storage', label: 'Storage', state: 'error', detail: 'sqlite folder not writable', hint: 'check AGENT_BOARD_DB' });
    } else if (cfg.mongo.uri) {
      out.push({ id: 'storage', label: 'Storage', state: 'warn', detail: 'sqlite, but a Mongo URI is also configured', hint: 'run `npm run migrate:mongo-to-sqlite`, then `--apply`, or set STORAGE=mongo' });
    } else {
      out.push({ id: 'storage', label: 'Storage', state: 'ok', detail: 'sqlite (folder writable)' });
    }
  } else if (storage === 'mongo') {
    out.push(cfg.mongo.uri
      ? { id: 'storage', label: 'Storage', state: 'ok', detail: 'mongo (URI set)' }
      : { id: 'storage', label: 'Storage', state: 'error', detail: 'STORAGE=mongo without a URI', hint: 'set MONGO_URI or MONGO_DATABASE_*' });
  } else {
    out.push({ id: 'storage', label: 'Storage', state: 'warn', detail: 'none', hint: 'blocks that need storage stay off' });
  }

  const gh = cfg.github.token;
  out.push(gh
    ? tokenCheck('github', 'GitHub', true, githubKind(gh))
    : { id: 'github', label: 'GitHub', state: 'off', detail: 'no GITHUB_TOKEN (the gh CLI login is used when available)' });
  out.push(tokenCheck('discord', 'Discord', !!cfg.discord.token));
  out.push(tokenCheck('slack', 'Slack', !!cfg.slack.token));
  out.push(tokenCheck('jira', 'Jira', !!cfg.trackers.jira));
  out.push(tokenCheck('linear', 'Linear', !!cfg.trackers.linear));
  const infra = ['digitalocean', 'heroku', 'azure', 'grafana', 'issabel'].filter(k => !!cfg.infra[k as keyof Config['infra']]);
  out.push(infra.length ? { id: 'infra', label: 'Infra', state: 'ok', detail: `set (${infra.join(', ')})` } : { id: 'infra', label: 'Infra', state: 'off', detail: 'not set' });
  out.push(tokenCheck('ntfy', 'ntfy', !!cfg.activities.ntfy));
  out.push(tokenCheck('panel', 'PANEL_READ_TOKEN', !!cfg.panel.readToken));

  if (opts.online) out.push(...await onlineChecks(cfg));
  out.push(...officeChecks(cfg, env));
  out.push(noLlmTraceCheck(cfg));
  out.push(...processSignalChecks(cfg));
  out.push(...r3Checks(cfg, env));
  return out;
}

export function summarize(checks: DoctorCheck[]): Record<DoctorState, number> {
  const s: Record<DoctorState, number> = { ok: 0, warn: 0, off: 0, error: 0 };
  for (const c of checks) s[c.state]++;
  return s;
}
