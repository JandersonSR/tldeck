// Doctor: checks the local setup (Node, storage, tokens, office) and reports states, never values.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO_ROOT, type Config } from '../config.js';
import { loadRoster } from '../office/roster.js';
import type { AgentCard } from '../office/types.js';
import { parseHeartbeatUrl } from '../ops/heartbeat.js';

export type DoctorState = 'ok' | 'warn' | 'off' | 'error';
export interface DoctorCheck { id: string; label: string; state: DoctorState; detail: string; hint?: string }
export interface DoctorOptions {
  online?: boolean; env?: Record<string, string | undefined>; nodeVersion?: string;
  /** Tests: pretend there is (or is not) a terminal, and where `~/.claude` lives. */
  tty?: boolean; home?: string;
}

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

/** Always-on mode: heartbeat URL and backup folder. Only states and counts, never the values. */
function opsChecks(cfg: Config): DoctorCheck[] {
  const { heartbeatUrl, backupDir } = cfg.ops;
  const out: DoctorCheck[] = [];
  out.push(!heartbeatUrl
    ? { id: 'heartbeat', label: 'Heartbeat', state: 'off', detail: 'TLDECK_HEARTBEAT_URL not set' }
    : parseHeartbeatUrl(heartbeatUrl)
      ? { id: 'heartbeat', label: 'Heartbeat', state: 'ok', detail: `https URL set, every ${cfg.ops.heartbeatSec}s` }
      : { id: 'heartbeat', label: 'Heartbeat', state: 'error', detail: 'not a valid https URL', hint: 'check TLDECK_HEARTBEAT_URL' });
  if (!backupDir) {
    out.push({ id: 'backup', label: 'Backups', state: 'off', detail: 'TLDECK_BACKUP_DIR not set' });
  } else if (cfg.mongo.storage !== 'sqlite' || !cfg.mongo.sqliteFile || cfg.mongo.sqliteFile === ':memory:') {
    out.push({ id: 'backup', label: 'Backups', state: 'warn', detail: 'backups need SQLite file storage', hint: 'use STORAGE=sqlite or back up MongoDB with its own tools' });
  } else if (/['"]/.test(backupDir) || !writableDir(backupDir)) {
    out.push({ id: 'backup', label: 'Backups', state: 'error', detail: 'folder not writable (or its path has quotes)', hint: 'check TLDECK_BACKUP_DIR' });
  } else {
    out.push({ id: 'backup', label: 'Backups', state: 'ok', detail: `folder writable, every ${cfg.ops.backupHours}h, keeps ${cfg.ops.backupKeep}` });
  }
  return out;
}

/** The office child process needs a login: without a terminal it can only use a long-lived token or saved credentials. */
function headlessAuthCheck(cfg: Config, env: Record<string, string | undefined>, opts: DoctorOptions): DoctorCheck | undefined {
  if (cfg.office.engine !== 'session') return undefined;
  const tty = opts.tty ?? !!process.stdout.isTTY;
  if (tty) return undefined;
  const hasToken = !!env.CLAUDE_CODE_OAUTH_TOKEN;
  const credentials = path.join(opts.home ?? os.homedir(), '.claude', '.credentials.json');
  if (hasToken || fs.existsSync(credentials)) {
    return { id: 'office-auth', label: 'Office headless auth', state: 'ok', detail: hasToken ? 'CLAUDE_CODE_OAUTH_TOKEN is set' : 'saved Claude Code credentials found' };
  }
  return { id: 'office-auth', label: 'Office headless auth', state: 'warn', detail: 'no terminal, no CLAUDE_CODE_OAUTH_TOKEN and no saved credentials', hint: 'run `claude setup-token` on a machine with a browser and set CLAUDE_CODE_OAUTH_TOKEN' };
}

/** Schedules, event triggers and the webhook listener: port/secret consistency and where answers would go. Never prints values. */
function autoStartChecks(cfg: Config, cards: AgentCard[]): DoctorCheck[] {
  const o = cfg.office;
  const out: DoctorCheck[] = [];
  const schedules = cards.reduce((n, c) => n + c.triggers.schedules.length, 0);
  const events = cards.flatMap(c => c.triggers.events.map(e => e.event));
  if (schedules || events.length) {
    out.push({ id: 'office-auto', label: 'Office schedules and events', state: 'ok', detail: `${schedules} schedule(s), ${events.length} event trigger(s)` });
    const roles = new Set(o.channels.map(c => c.role));
    const lost = cards.filter(c => (c.triggers.schedules.length || c.triggers.events.length) && !c.triggers.channels.some(r => roles.has(r))).map(c => c.id);
    if (lost.length) out.push({ id: 'office-auto-channel', label: 'Office schedule channel', state: 'error', detail: `no channel from OFFICE_CHANNELS for: ${lost.join(', ')}`, hint: 'the answer of a scheduled or event run is posted in the first channel of gatilhos.canais' });
  }
  const wantsWebhook = events.some(e => e.startsWith('webhook:'));
  if (o.webhookPort) {
    if (o.webhookPort === cfg.port) out.push({ id: 'office-webhook', label: 'Office webhook', state: 'error', detail: 'OFFICE_WEBHOOK_PORT is the same as the deck port', hint: 'choose another port' });
    else if (!o.webhookSecret) out.push({ id: 'office-webhook', label: 'Office webhook', state: 'error', detail: 'OFFICE_WEBHOOK_PORT is set without OFFICE_WEBHOOK_SECRET: every request is refused', hint: 'set OFFICE_WEBHOOK_SECRET (the HMAC key shared with the sender)' });
    else if (o.webhookSecret.length < 16) out.push({ id: 'office-webhook', label: 'Office webhook', state: 'warn', detail: 'OFFICE_WEBHOOK_SECRET is shorter than 16 characters', hint: 'use a long random secret' });
    else if (!wantsWebhook) out.push({ id: 'office-webhook', label: 'Office webhook', state: 'warn', detail: 'listening on 127.0.0.1 but no card subscribes to a webhook:<source> event' });
    else out.push({ id: 'office-webhook', label: 'Office webhook', state: 'ok', detail: 'listening on 127.0.0.1 with a secret' });
  } else if (o.webhookSecret) {
    out.push({ id: 'office-webhook', label: 'Office webhook', state: 'warn', detail: 'OFFICE_WEBHOOK_SECRET is set but OFFICE_WEBHOOK_PORT is not: the listener is off', hint: 'set OFFICE_WEBHOOK_PORT or remove the secret' });
  } else if (wantsWebhook) {
    out.push({ id: 'office-webhook', label: 'Office webhook', state: 'warn', detail: 'a card subscribes to a webhook:<source> event but OFFICE_WEBHOOK_PORT is not set', hint: 'set OFFICE_WEBHOOK_PORT and OFFICE_WEBHOOK_SECRET' });
  }
  return out;
}

function officeChecks(cfg: Config, env: Record<string, string | undefined>, opts: DoctorOptions = {}): DoctorCheck[] {
  const o = cfg.office;
  if (!o.enabled) {
    const off: DoctorCheck[] = [{ id: 'office', label: 'Office', state: 'off', detail: 'disabled', hint: 'set OFFICE_ENABLED=1 to turn it on' }];
    if (o.webhookPort || o.webhookSecret) off.push({ id: 'office-webhook', label: 'Office webhook', state: 'warn', detail: 'OFFICE_WEBHOOK_PORT/OFFICE_WEBHOOK_SECRET are set but the office is off', hint: 'set OFFICE_ENABLED=1 or unset them' });
    if (o.gateway || o.dmApprovals) off.push({ id: 'office-gateway', label: 'Office gateway', state: 'warn', detail: 'OFFICE_GATEWAY/OFFICE_DM_APPROVALS are set but the office is off', hint: 'set OFFICE_ENABLED=1 or unset them' });
    return off;
  }
  const out: DoctorCheck[] = [];
  const auth = headlessAuthCheck(cfg, env, opts);
  if (auth) out.push(auth);
  out.push(o.ownerId
    ? { id: 'office-owner', label: 'Office owner', state: 'ok', detail: 'owner chat user id set' }
    : { id: 'office-owner', label: 'Office owner', state: 'error', detail: 'no owner', hint: 'set OFFICE_OWNER_CHAT_USER_ID (or DISCORD_MY_USER_ID)' });
  out.push(cfg.chatProvider === 'discord' && cfg.discord.token
    ? { id: 'office-chat', label: 'Office chat', state: 'ok', detail: 'Discord with bot token' }
    : { id: 'office-chat', label: 'Office chat', state: 'error', detail: 'needs Discord with DISCORD_BOT_TOKEN', hint: 'set CHAT_PROVIDER=discord and DISCORD_BOT_TOKEN' });
  out.push(o.channels.length
    ? { id: 'office-channels', label: 'Office channels', state: 'ok', detail: `${o.channels.length} configured (${o.channels.map(c => c.role).join(', ')})` }
    : { id: 'office-channels', label: 'Office channels', state: 'warn', detail: 'none', hint: 'set OFFICE_CHANNELS=role=channelId;...' });

  if (o.dmApprovals && !o.gateway) {
    out.push({ id: 'office-dm', label: 'Office DM approvals', state: 'warn', detail: 'OFFICE_DM_APPROVALS needs the gateway', hint: 'set OFFICE_GATEWAY=1 (buttons arrive through it)' });
  } else if (o.gateway) {
    out.push({ id: 'office-gateway', label: 'Office gateway', state: 'ok', detail: o.dmApprovals ? 'on, with DM approvals' : 'on (polling stays as catch-up)' });
  }

  const roster = loadRoster(o.agentsDir, env);
  out.push(roster.cards.length
    ? { id: 'office-roster', label: 'Office roster', state: 'ok', detail: `${roster.cards.length} agent(s): ${roster.cards.map(c => c.id).join(', ')}` }
    : { id: 'office-roster', label: 'Office roster', state: 'warn', detail: 'no agents', hint: `copy a card into ${o.agentsDir}` });
  for (const er of roster.errors) out.push({ id: 'office-card', label: 'Office card', state: 'error', detail: er.error });

  out.push(...autoStartChecks(cfg, roster.cards));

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
  out.push(...opsChecks(cfg));
  out.push(...officeChecks(cfg, env, opts));
  return out;
}

export function summarize(checks: DoctorCheck[]): Record<DoctorState, number> {
  const s: Record<DoctorState, number> = { ok: 0, warn: 0, off: 0, error: 0 };
  for (const c of checks) s[c.state]++;
  return s;
}
