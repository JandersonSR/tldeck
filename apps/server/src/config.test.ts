import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { CONFIG_ROOT, parseConfig, REPO_ROOT } from './config.js';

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

  it('NO_LLM_TRACE_REPOS: empty by default, lowercase patterns when set', () => {
    expect(parseConfig({}).noLlmTrace.patterns).toEqual([]);
    expect(parseConfig({ NO_LLM_TRACE_REPOS: '' }).noLlmTrace.patterns).toEqual([]);
    expect(parseConfig({ NO_LLM_TRACE_REPOS: '*Client-X*, api-x ,' }).noLlmTrace.patterns).toEqual(['*client-x*', 'api-x']);
  });

  it('DAILY_GIT_AUTHOR: unset by default, trimmed when set', () => {
    expect(parseConfig({}).daily.gitAuthor).toBeUndefined();
    expect(parseConfig({ DAILY_GIT_AUTHOR: ' me@example.com ' }).daily.gitAuthor).toBe('me@example.com');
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

  it('R2 groups: defaults, merge off by default', () => {
    const c = parseConfig({});
    expect(c.risk).toEqual({ criticalPaths: [], highScore: 6, mediumScore: 3, hotMinPrs: 4, newAuthorPrs: 3 });
    expect(c.merge).toEqual({ enabled: false, method: 'repo' });
    expect(c.trace).toEqual({ suspectHours: 48, serviceRepos: [] });
    expect(c.report.notifyAt).toBeUndefined();
    expect(c.flow).toEqual({ wipLimit: undefined, stalePercentile: 85, staleMinSamples: 10, staleFallbackHours: 48, staleNotify: true });
    expect(c.ci).toEqual({ repos: [], pollMin: 30, lookbackDays: 14, failRateWarn: 20, flakyWarn: 3 });
    expect(c.slo).toMatchObject({ file: undefined, pollMin: 10, freezeAt: 100, prometheus: undefined });
    expect(c.webhooks).toEqual({ port: undefined, githubSecret: undefined, secret: undefined, sigHeader: 'x-tldeck-signature' });
    expect(parseConfig({ MERGE_AUTHORIZE: '' }).merge.enabled).toBe(false);
  });

  it('R2 groups: parses values', () => {
    const c = parseConfig({
      RISK_CRITICAL_PATHS: 'src/auth/**;db/migrations/**', MERGE_AUTHORIZE: 'on', MERGE_METHOD: 'squash',
      TRACE_SERVICE_REPOS: 'api=org/api|org/api-worker;web=org/web', REPORT_NOTIFY_AT: '09:30',
      WIP_LIMIT_PER_PERSON: '3', CI_REPOS: 'org/a, org/b', WEBHOOKS_PORT: '9998', PROMETHEUS_URL: 'http://prom:9090/',
    });
    expect(c.risk.criticalPaths).toEqual(['src/auth/**', 'db/migrations/**']);
    expect(c.merge).toEqual({ enabled: true, method: 'squash' });
    expect(c.trace.serviceRepos).toEqual([{ service: 'api', repos: ['org/api', 'org/api-worker'] }, { service: 'web', repos: ['org/web'] }]);
    expect(c.report.notifyAt).toBe('09:30');
    expect(c.flow.wipLimit).toBe(3);
    expect(c.ci.repos).toEqual(['org/a', 'org/b']);
    expect(c.webhooks.port).toBe(9998);
    expect(c.slo.prometheus).toEqual({ url: 'http://prom:9090', token: undefined });
    expect(parseConfig({ REPORT_NOTIFY_AT: '25:99' }).report.notifyAt).toBeUndefined();
  });

  it('WEBHOOKS_PORT must be in range and differ from the deck port', () => {
    expect(() => parseConfig({ WEBHOOKS_PORT: '80' })).toThrow();
    expect(() => parseConfig({ WEBHOOKS_PORT: '9999' })).toThrow();
    expect(() => parseConfig({ WEBHOOKS_PORT: '9000', AGENT_BOARD_PORT: '9000' })).toThrow();
  });

  it('the demo turns off merge, webhooks, CI repos and SLOs', () => {
    const c = parseConfig({ DEMO: '1', MERGE_AUTHORIZE: 'on', WEBHOOKS_PORT: '9998', CI_REPOS: 'org/a', SLO_FILE: 'x.json' });
    expect(c.merge.enabled).toBe(false);
    expect(c.webhooks.port).toBeUndefined();
    expect(c.ci.repos).toEqual([]);
    expect(c.slo.file).toBeUndefined();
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

  it('refuses limits out of range', () => {
    expect(() => parseConfig({ MAX_CONCURRENT_SESSIONS: '99' })).toThrow();
  });
});

describe('parseConfig (R3 base)', () => {
  it('billing and phone approvals are off by default', () => {
    const c = parseConfig({});
    expect(c.finops.cloudBilling).toBe(false);
    expect(c.office.approvals.enabled).toBe(false);
    expect(c.office.approvals.mergeReady).toBe(true);
    expect(c.finops.alertPcts).toEqual([80, 100]);
    expect(c.catalog.file).toBeUndefined();
  });

  it('owner reactions on delegated work are on by default and can be turned off', () => {
    expect(parseConfig({}).office.runReactions).toBe(true);
    expect(parseConfig({ OFFICE_RUN_REACTIONS: 'off' }).office.runReactions).toBe(false);
  });

  it('the office output folder defaults under the home folder and can be set', () => {
    expect(parseConfig({}).office.outputDir).toMatch(/office[\\/]output$/);
    expect(parseConfig({ OFFICE_OUTPUT_DIR: '/priv/out' }).office.outputDir).toBe(path.resolve('/priv/out'));
  });

  it('keeps only valid manual costs', () => {
    expect(parseConfig({ FINOPS_MANUAL_COSTS: 'do=12.5;x=abc' }).finops.manual).toEqual([{ label: 'do', amount: 12.5 }]);
  });

  it('CONFIG_ROOT defaults to REPO_ROOT', () => {
    expect(process.env.TLDECK_CONFIG_ROOT).toBeUndefined();
    expect(CONFIG_ROOT).toBe(REPO_ROOT);
  });

  it('the demo turns billing and approvals off', () => {
    const c = parseConfig({ DEMO: '1', FINOPS_CLOUD_BILLING: 'on', OFFICE_APPROVALS: 'on', CATALOG_FILE: 'catalog.json' });
    expect(c.finops.cloudBilling).toBe(false);
    expect(c.office.approvals.enabled).toBe(false);
    expect(c.catalog.file).toBeUndefined();
  });
});
