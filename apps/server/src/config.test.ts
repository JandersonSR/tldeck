import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';

describe('parseConfig', () => {
  it('applies the default limits and port', () => {
    const c = parseConfig({});
    expect(c.port).toBe(9999);
    expect(c.limits).toEqual({ maxConcurrent: 2, timeoutMin: 20, maxDailyRuns: 30, pollIntervalMin: 5 });
    expect(c.mongo.uri).toBeUndefined();
  });

  it('treats an empty string as not configured', () => {
    const c = parseConfig({ DISCORD_BOT_TOKEN: '', MAX_CONCURRENT_SESSIONS: '' });
    expect(c.discord.token).toBeUndefined();
    expect(c.limits.maxConcurrent).toBe(2);
  });

  it('an empty STORAGE (as in .env.example) means auto', () => {
    expect(parseConfig({ STORAGE: '' }).mongo.storage).toBe('sqlite');
    expect(parseConfig({ STORAGE: '', MONGO_URI: 'mongodb://localhost/x' }).mongo.storage).toBe('sqlite');
  });

  it('STORAGE=mongo is the only way to use MongoDB', () => {
    expect(parseConfig({ STORAGE: 'mongo', MONGO_URI: 'mongodb://localhost/x' }).mongo.storage).toBe('mongo');
  });

  it('parses the office settings', () => {
    const off = parseConfig({});
    expect(off.office.enabled).toBe(false);
    expect(off.office.digestTimes).toEqual(['09:00', '13:00', '17:00']);
    expect(off.office.engine).toBe('session');
    expect(off.office.pollSec).toBe(20);
    expect(off.office.maxRunsPerAgentDay).toBeUndefined();

    const c = parseConfig({
      OFFICE_ENABLED: 'yes', DISCORD_MY_USER_ID: '111',
      OFFICE_CHANNELS: 'support=222;triage=333',
      OFFICE_DIGEST_TIMES: '08:30, 25:00, 9:00, 18:45',
      OFFICE_MAX_RUNS_PER_AGENT_DAY: '5', OFFICE_MAX_USD_PER_AGENT_MONTH: '12.5',
    });
    expect(c.office.enabled).toBe(true);
    expect(c.office.ownerId).toBe('111');
    expect(c.office.channels).toEqual([{ role: 'support', id: '222' }, { role: 'triage', id: '333' }]);
    expect(c.office.digestTimes).toEqual(['08:30', '18:45']);
    expect(c.office.maxRunsPerAgentDay).toBe(5);
    expect(c.office.maxUsdPerAgentMonth).toBe(12.5);
    expect(parseConfig({ OFFICE_OWNER_CHAT_USER_ID: '999', DISCORD_MY_USER_ID: '111' }).office.ownerId).toBe('999');
    expect(parseConfig({ DEMO: '1', OFFICE_ENABLED: '1' }).office.enabled).toBe(false);
  });

  it('exposes the panel read token', () => {
    expect(parseConfig({}).panel.readToken).toBeUndefined();
    expect(parseConfig({ PANEL_READ_TOKEN: 'x' }).panel.readToken).toBe('x');
  });

  it('monta a URI do Mongo no formato legado (inclusive a grafia antiga CUSTERNAME)', () => {
    const c = parseConfig({
      MONGO_DATABASE_NAME: 'db', MONGO_DATABASE_USER: 'u@x', MONGO_DATABASE_PASS: 'p/s', MONGO_DATABASE_CUSTERNAME: 'c0',
    });
    expect(c.mongo.uri).toBe('mongodb+srv://u%40x:p%2Fs@c0.mongodb.net/db?retryWrites=true&w=majority');
  });

  it('MONGO_URI takes precedence', () => {
    expect(parseConfig({ MONGO_URI: 'mongodb://localhost/x', MONGO_DATABASE_NAME: 'y' }).mongo.uri).toBe('mongodb://localhost/x');
  });

  it('parses lists', () => {
    const c = parseConfig({
      DISCORD_WATCH_CHANNELS: 'tickets:111, revisao:222',
      REPOS: 'core=C:\\reps\\core;hooks=C:\\reps\\hooks',
      TEAM_GITHUB_LOGINS: 'dev1:Ana,dev2:Hugo',
      MASK_EXTRA_PATTERNS: 'A\\d+;;B\\d+',
    });
    expect(c.discord.watchChannels).toEqual([{ label: 'tickets', id: '111' }, { label: 'revisao', id: '222' }]);
    expect(c.paths.repos).toEqual([{ slug: 'core', path: 'C:\\reps\\core' }, { slug: 'hooks', path: 'C:\\reps\\hooks' }]);
    expect(c.github.team).toEqual([{ login: 'dev1', name: 'Ana' }, { login: 'dev2', name: 'Hugo' }]);
    expect(c.maskExtraPatterns).toEqual(['A\\d+', 'B\\d+']);
  });

  it('reads skill names per role and ignores unknown roles', () => {
    const c = parseConfig({ SKILL_NAMES: 'review=kit-review,daily=kit-daily,outro=x' });
    expect(c.skills).toEqual({ review: 'kit-review', daily: 'kit-daily' });
  });

  it('reads several feature RAGs and the routes per repo', () => {
    const c = parseConfig({ FEAT_MAPS: 'core=/maps/a;beta=/maps/b', FEAT_MAP_ROUTES: 'beta=beta-*|legacy-*;core=*' });
    expect(c.paths.featMaps).toEqual([{ name: 'core', path: '/maps/a' }, { name: 'beta', path: '/maps/b' }]);
    expect(c.featMapRoutes).toEqual([{ name: 'beta', patterns: ['beta-*', 'legacy-*'] }, { name: 'core', patterns: ['*'] }]);
    expect(c.featContextTokens).toBe(6000);
  });

  it('reads the deploy branches', () => {
    expect(parseConfig({ DEPLOY_BASE_BRANCHES: 'production, jobs' }).deploy.baseBranches).toEqual(['production', 'jobs']);
    expect(parseConfig({}).deploy.baseBranches).toEqual([]);
  });

  it('always-on settings are off by default and keep the previous office behavior', () => {
    const c = parseConfig({});
    expect(c.ops).toEqual({ heartbeatUrl: undefined, heartbeatSec: 60, backupDir: undefined, backupHours: 6, backupKeep: 14 });
    expect(c.office).toMatchObject({ enabled: false, maxAttempts: 3, maxRunsDay: undefined, gateway: false, dmApprovals: false });
  });

  it('reads heartbeat, backup and queue limits', () => {
    const c = parseConfig({
      TLDECK_HEARTBEAT_URL: 'https://push.example.com/abc', TLDECK_HEARTBEAT_SEC: '120', TLDECK_BACKUP_DIR: '/data/backups',
      TLDECK_BACKUP_HOURS: '12', TLDECK_BACKUP_KEEP: '5', OFFICE_MAX_ATTEMPTS: '4', OFFICE_MAX_RUNS_DAY: '50',
    });
    expect(c.ops).toMatchObject({ heartbeatUrl: 'https://push.example.com/abc', heartbeatSec: 120, backupHours: 12, backupKeep: 5 });
    expect(c.ops.backupDir).toMatch(/backups$/);
    expect(c.office).toMatchObject({ maxAttempts: 4, maxRunsDay: 50 });
  });

  it('refuses always-on values out of range', () => {
    expect(() => parseConfig({ TLDECK_HEARTBEAT_SEC: '5' })).toThrow();
    expect(() => parseConfig({ TLDECK_HEARTBEAT_SEC: '4000' })).toThrow();
    expect(() => parseConfig({ TLDECK_BACKUP_HOURS: '0' })).toThrow();
    expect(() => parseConfig({ TLDECK_BACKUP_HOURS: '169' })).toThrow();
    expect(() => parseConfig({ OFFICE_MAX_ATTEMPTS: '0' })).toThrow();
  });

  it('refuses limits out of range', () => {
    expect(() => parseConfig({ MAX_CONCURRENT_SESSIONS: '99' })).toThrow();
  });

  it('webhook listener is off by default and validates its port', () => {
    expect(parseConfig({}).office).toMatchObject({ webhookPort: undefined, webhookSecret: undefined });
    expect(parseConfig({ OFFICE_WEBHOOK_PORT: '', OFFICE_WEBHOOK_SECRET: '' }).office).toMatchObject({ webhookPort: undefined, webhookSecret: undefined });
    expect(parseConfig({ OFFICE_WEBHOOK_PORT: '9911', OFFICE_WEBHOOK_SECRET: 's3cret' }).office).toMatchObject({ webhookPort: 9911, webhookSecret: 's3cret' });
    expect(() => parseConfig({ OFFICE_WEBHOOK_PORT: '80' })).toThrow();
    expect(() => parseConfig({ OFFICE_WEBHOOK_PORT: '70000' })).toThrow();
  });

  it('reads the office gateway and DM approval switches', () => {
    expect(parseConfig({ OFFICE_GATEWAY: '1', OFFICE_DM_APPROVALS: 'true' }).office).toMatchObject({ gateway: true, dmApprovals: true });
    expect(parseConfig({ OFFICE_GATEWAY: '0' }).office.gateway).toBe(false);
  });
});
