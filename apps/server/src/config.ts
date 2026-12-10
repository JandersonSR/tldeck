// Single server configuration: reads the .env at the repo root and validates it with Zod.
// Nothing company-specific lives in the code — everything comes from here. Empty field = integration off.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { parseLang, type ContentLang } from './domain/lang.js';
import { DEFAULT_FAILURE_RE } from './domain/dora.js';
import { parseNotifyRules, type NotifyRules } from './domain/activities.js';
import { DEFAULT_NO_LLM_TRACE, parseTracePatterns } from './agents/no-llm-trace.js';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** Where .env, the catalog, the SLO file and the office folders are resolved from (TLDECK_CONFIG_ROOT, default = REPO_ROOT). */
export const CONFIG_ROOT = path.resolve(process.env.TLDECK_CONFIG_ROOT?.trim() || REPO_ROOT);

/** Loads the root .env without overwriting variables already set in the process. */
export function loadDotEnv(file = path.join(CONFIG_ROOT, '.env')): void {
  if (!fs.existsSync(file)) return;
  try { process.loadEnvFile(file); } catch { /* .env inválido: segue só com o ambiente */ }
}

const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optStr = z.preprocess(empty, z.string().trim().optional());
const intWithDefault = (def: number, min: number, max: number) =>
  z.preprocess(empty, z.coerce.number().int().min(min).max(max).default(def));

/** "a:b,c:d" -> [{key:'a', value:'b'}, ...] */
function pairs(raw: string | undefined, sep = ',', kv = ':'): Array<{ key: string; value: string }> {
  if (!raw) return [];
  return raw.split(sep).map(p => p.trim()).filter(Boolean).map(p => {
    const i = p.indexOf(kv);
    return i < 0 ? { key: p, value: p } : { key: p.slice(0, i).trim(), value: p.slice(i + 1).trim() };
  });
}
const safeRegex = (p: string) => { try { return new RegExp(p, 'i'); } catch { return /deploy/i; } };
const list = (raw: string | undefined, sep = ',') => (raw ? raw.split(sep).map(s => s.trim()).filter(Boolean) : []);

const EnvSchema = z.object({
  AGENT_BOARD_PORT: intWithDefault(9999, 1024, 65535),
  AGENT_BOARD_WEB_DEV_PORT: intWithDefault(5173, 1024, 65535),
  AGENT_BOARD_APPROVAL_WAIT: intWithDefault(120, 0, 3600),

  MONGO_URI: optStr,
  STORAGE: z.preprocess(empty, z.enum(['auto', 'sqlite', 'mongo', 'none']).default('auto')),
  AGENT_BOARD_DB: optStr,
  MONGO_DATABASE_NAME: optStr,
  MONGO_DATABASE_USER: optStr,
  MONGO_DATABASE_PASS: optStr,
  MONGO_DATABASE_CLUSTERNAME: optStr,
  MONGO_DATABASE_CUSTERNAME: optStr, // old spelling accepted for compatibility
  MONGO_LEGACY_PR_DATABASE: optStr,
  MONGO_LEGACY_PR_COLLECTION: optStr,

  GITHUB_TOKEN: optStr,
  GITHUB_ORG: optStr,
  GITHUB_LOGIN: optStr,
  GITHUB_BOARD_REPO: optStr,
  TEAM_GITHUB_LOGINS: optStr,

  DISCORD_BOT_TOKEN: optStr,
  DISCORD_GUILD_ID: optStr,
  DISCORD_DAILY_CHANNEL_ID: optStr,
  DISCORD_WATCH_CHANNELS: optStr,
  DISCORD_MY_USER_ID: optStr,
  DISCORD_MY_ROLE_IDS: optStr,
  TEAM_DISCORD_MEMBERS: optStr,

  CHAT_PROVIDER: z.preprocess(empty, z.enum(['discord', 'slack']).optional()),
  SLACK_BOT_TOKEN: optStr,
  SLACK_DAILY_CHANNEL_ID: optStr,
  SLACK_WATCH_CHANNELS: optStr,
  SLACK_MY_USER_ID: optStr,
  SLACK_MY_GROUP_IDS: optStr,
  TEAM_SLACK_MEMBERS: optStr,

  JIRA_BASE_URL: optStr,
  JIRA_EMAIL: optStr,
  JIRA_API_TOKEN: optStr,
  JIRA_JQL: optStr,
  JIRA_DEPLOY_DATE_FIELD: optStr,
  JIRA_PROJECT_KEYS: optStr,
  LINEAR_API_KEY: optStr,
  LINEAR_TEAM_KEYS: optStr,
  LINEAR_DUE_DATE_IS_DEPLOY: optStr,

  FEAT_MAPS: optStr,
  FEAT_MAP_ROUTES: optStr,
  FEAT_CONTEXT_TOKENS: intWithDefault(6000, 500, 50_000),
  SKILLS_KIT_PATH: optStr,
  SKILL_NAMES: optStr,
  WORKTREES_DIR: optStr,
  REPOS: optStr,
  REPOS_ROOT: optStr,
  NO_LLM_TRACE_REPOS: optStr,
  DAILY_GIT_AUTHOR: optStr,
  AGENT_MODEL_REVIEW: optStr,
  AGENT_MODEL_TASK: optStr,
  AGENT_MODEL_TRIAGE: optStr,
  AGENT_MODEL_TASK_HIGH: optStr,
  AGENT_KIT_MODE: z.preprocess(empty, z.enum(['on', 'off']).optional()),
  DISPATCH_INTERVAL_SEC: intWithDefault(15, 5, 300),
  AGENT_BOARD_DESKTOP: z.preprocess(empty, z.enum(['os', 'off']).default('os')),
  AGENT_BOARD_TOAST_APPID: optStr,

  MAX_CONCURRENT_SESSIONS: intWithDefault(2, 1, 10),
  SESSION_TIMEOUT_MIN: intWithDefault(20, 1, 180),
  MAX_DAILY_RUNS: intWithDefault(30, 1, 1000),
  POLL_INTERVAL_MIN: intWithDefault(5, 1, 120),

  MASK_EXTRA_PATTERNS: optStr,

  TEAM_TZ_OFFSET_MIN: z.preprocess(empty, z.coerce.number().int().min(-720).max(840).default(-180)),
  QUEUE_TYPE_ORDER: optStr,
  HOLIDAYS: optStr,
  PRS_LOOKBACK_DAYS: intWithDefault(14, 1, 90),
  GITHUB_PROJECTS: optStr,
  DEPLOY_DATE_FIELD: optStr,
  DEPLOY_LOOKBACK_DAYS: intWithDefault(7, 0, 90),
  DEPLOY_BASE_BRANCHES: optStr,
  DEPLOY_PROD_BRANCHES: optStr,
  TASK_TEST_COMMANDS: optStr,
  TASK_VERIFY: optStr,
  DORA_FAILURE_RE: optStr,
  DEMO: optStr,
  INFRA_POLL_SEC: intWithDefault(60, 15, 3600),
  INFRA_CPU_WARN: intWithDefault(80, 1, 100),
  INFRA_CPU_CRIT: intWithDefault(90, 1, 100),
  INFRA_MEM_CRIT: intWithDefault(90, 1, 100),
  INFRA_SUSTAIN_MIN: intWithDefault(5, 0, 120),
  INFRA_AUTO_INCIDENT: z.preprocess(empty, z.enum(['critical', 'off']).default('critical')),
  INFRA_PROD_RE: optStr,
  INFRA_LANG: optStr,
  CONTENT_LANG: optStr,
  DIGITALOCEAN_TOKEN: optStr,
  DIGITALOCEAN_TAG: optStr,
  HEROKU_API_KEY: optStr,
  HEROKU_APPS: optStr,
  AZURE_TENANT_ID: optStr,
  AZURE_CLIENT_ID: optStr,
  AZURE_CLIENT_SECRET: optStr,
  AZURE_SUBSCRIPTION_ID: optStr,
  AZURE_HEALTH_API_VERSION: optStr,
  GRAFANA_URL: optStr,
  GRAFANA_TOKEN: optStr,
  ISSABEL_URL: optStr,
  ISSABEL_TOKEN: optStr,
  ISSABEL_NAME: optStr,
  DEMO_LANG: optStr,
  AGENT_BOARD_NTFY: optStr,
  ACTIVITY_NOTIFY_HOURS: optStr,
  PANEL_READ_TOKEN: optStr,
  OFFICE_ENABLED: optStr,
  OFFICE_OWNER_CHAT_USER_ID: optStr,
  OFFICE_AGENTS_DIR: optStr,
  OFFICE_MCP_CONFIG: optStr,
  OFFICE_CHANNELS: optStr,
  OFFICE_PERSONA_WEBHOOKS: optStr,
  OFFICE_DEBRIEF_INBOX: optStr,
  OFFICE_OUTPUT_DIR: optStr,
  OFFICE_DIGEST_TIMES: optStr,
  OFFICE_MAX_RUNS_PER_AGENT_DAY: z.preprocess(empty, z.coerce.number().int().min(1).max(1000).optional()),
  OFFICE_MAX_USD_PER_AGENT_MONTH: z.preprocess(empty, z.coerce.number().min(0).max(10000).optional()),
  OFFICE_ENGINE: z.preprocess(empty, z.enum(['session', 'api']).default('session')),
  OFFICE_LEDGER_DAYS: intWithDefault(90, 7, 3650),
  OFFICE_AUDIT_DAYS: intWithDefault(180, 30, 3650),
  OFFICE_POLL_SEC: intWithDefault(20, 10, 600),

  RISK_CRITICAL_PATHS: optStr,
  RISK_HIGH_SCORE: intWithDefault(6, 1, 50),
  RISK_MEDIUM_SCORE: intWithDefault(3, 1, 50),
  RISK_HOT_MIN_PRS: intWithDefault(4, 2, 100),
  RISK_NEW_AUTHOR_PRS: intWithDefault(3, 1, 100),
  MERGE_AUTHORIZE: z.preprocess(empty, z.enum(['on', 'off']).default('off')),
  MERGE_METHOD: z.preprocess(empty, z.enum(['repo', 'squash', 'merge', 'rebase']).default('repo')),
  TRACE_SUSPECT_HOURS: intWithDefault(48, 1, 720),
  TRACE_SERVICE_REPOS: optStr,
  REPORT_NOTIFY_AT: optStr,
  WIP_LIMIT_PER_PERSON: z.preprocess(empty, z.coerce.number().int().min(1).max(50).optional()),
  STALE_PR_PERCENTILE: intWithDefault(85, 50, 99),
  STALE_PR_MIN_SAMPLES: intWithDefault(10, 1, 1000),
  STALE_PR_FALLBACK_HOURS: intWithDefault(48, 1, 720),
  STALE_PR_NOTIFY: z.preprocess(empty, z.enum(['on', 'off']).default('on')),
  CI_REPOS: optStr,
  CI_POLL_MIN: intWithDefault(30, 5, 1440),
  CI_LOOKBACK_DAYS: intWithDefault(14, 1, 90),
  CI_FAIL_RATE_WARN: intWithDefault(20, 1, 100),
  CI_FLAKY_WARN: intWithDefault(3, 1, 1000),
  SLO_FILE: optStr,
  SLO_POLL_MIN: intWithDefault(10, 1, 1440),
  SLO_FREEZE_AT: intWithDefault(100, 1, 1000),
  PROMETHEUS_URL: optStr,
  PROMETHEUS_TOKEN: optStr,
  WEBHOOKS_PORT: z.preprocess(empty, z.coerce.number().int().min(1024).max(65535).optional()),
  WEBHOOKS_GITHUB_SECRET: optStr,
  WEBHOOKS_SECRET: optStr,
  WEBHOOKS_SIG_HEADER: z.preprocess(empty, z.string().trim().toLowerCase().default('x-tldeck-signature')),
  CATALOG_FILE: optStr,
  DEPS_POLL_MIN: intWithDefault(360, 60, 1440),
  DEPS_WARN_SEVERITY: z.preprocess(empty, z.enum(['critical', 'high', 'medium', 'low']).default('high')),
  DEPS_RELEASE_STALE_DAYS: intWithDefault(180, 7, 3650),
  FINOPS_CLOUD_BILLING: z.preprocess(empty, z.enum(['on', 'off']).default('off')),
  FINOPS_AI_BUDGET_USD_MONTH: z.preprocess(empty, z.coerce.number().min(0).optional()),
  FINOPS_CLOUD_BUDGET_MONTH: z.preprocess(empty, z.coerce.number().min(0).optional()),
  FINOPS_CURRENCY: z.preprocess(empty, z.string().trim().regex(/^[A-Z]{3}$/).default('USD')),
  FINOPS_ALERT_PCTS: z.preprocess(empty, z.string().trim().default('80,100')),
  FINOPS_MANUAL_COSTS: optStr,
  FINOPS_POLL_HOURS: intWithDefault(6, 1, 48),
  AZURE_COST_API_VERSION: z.preprocess(empty, z.string().trim().default('2023-03-01')),
  OFFICE_APPROVALS: z.preprocess(empty, z.enum(['on', 'off']).default('off')),
  OFFICE_APPROVALS_CHANNEL_ID: optStr,
  OFFICE_APPROVALS_TTL_HOURS: intWithDefault(24, 1, 168),
  OFFICE_APPROVALS_MERGE_READY: z.preprocess(empty, z.enum(['on', 'off']).default('on')),
  OFFICE_RUN_REACTIONS: z.preprocess(empty, z.enum(['on', 'off']).default('on')),
  LEARNING_WINDOW_DAYS: intWithDefault(90, 14, 365),
  LEARNING_MIN_EVIDENCE: intWithDefault(3, 1, 100),
});

export const SKILL_ROLES = ['review', 'reviewInbox', 'daily', 'dailyDigest'] as const;
export type SkillRole = (typeof SKILL_ROLES)[number];

export type RawEnv = z.infer<typeof EnvSchema>;

export interface Config {
  port: number;
  webDevPort: number;
  approvalWait: number;
  mongo: {
    uri: string | undefined; dbName: string | undefined; legacyPr: { db: string; collection: string } | undefined;
    /** Where the deck keeps its data: a local SQLite file (default), MongoDB (with MONGO_URI) or nothing. */
    storage?: 'sqlite' | 'mongo' | 'none'; sqliteFile?: string;
  };
  github: { token: string | undefined; org: string | undefined; login: string | undefined; boardRepo: string | undefined; team: Array<{ login: string; name: string }> };
  discord: {
    token: string | undefined; guildId: string | undefined; dailyChannelId: string | undefined;
    watchChannels: Array<{ label: string; id: string }>; myUserId: string | undefined; myRoleIds: string[];
    team: Array<{ id: string; name: string }>;
  };
  slack: {
    token: string | undefined; dailyChannelId: string | undefined;
    watchChannels: Array<{ label: string; id: string }>; myUserId: string | undefined; myGroupIds: string[];
    team: Array<{ id: string; name: string }>;
  };
  /** Which chat feeds the daily, blockers and mentions (one at a time). */
  chatProvider: 'discord' | 'slack' | undefined;
  trackers: {
    jira?: { baseUrl: string; email: string; token: string; jql: string | undefined; deployDateField: string | undefined; projectKeys: string[] } | undefined;
    linear?: { apiKey: string; teamKeys: string[]; dueDateIsDeploy: boolean } | undefined;
  };
  paths: {
    /** RAGs de features (clones locais): nome -> pasta. */
    featMaps: Array<{ name: string; path: string }>;
    skillsKit: string | undefined; worktrees: string; repos: Array<{ slug: string; path: string }>;
    /** Folder with the clones (repo "x" = <reposRoot>/x when it is not in REPOS). */
    reposRoot: string;
    /** Folder for background runs (isolated cwd for the review agents). */
    runs: string;
  };
  /** Role -> skill name in the kit (e.g. review=my-review-skill). Names live in .env. */
  skills: Partial<Record<SkillRole, string>>;
  /** Which RAG applies to which target repo (globs on the repo slug). No route = all RAGs. */
  featMapRoutes: Array<{ name: string; patterns: string[] }>;
  featContextTokens: number;
  agentModels: { review: string; task: string; triage: string; taskHigh: string };
  /** Kit mode: the task agents get the kit's CLAUDE.md and subagents (SKILLS_KIT_PATH + AGENT_KIT_MODE != off). */
  agentKitMode: boolean;
  /** How often the dispatcher looks at the agent requests (seconds). */
  dispatchIntervalSec: number;
  limits: { maxConcurrent: number; timeoutMin: number; maxDailyRuns: number; pollIntervalMin: number };
  maskExtraPatterns: string[];
  team: { tzOffsetMin: number; holidays: Set<string> };
  queueTypeOrder: string | undefined;
  prsLookbackDays: number;
  deploy: { projects: number[]; dateField: RegExp; lookbackDays: number; baseBranches: string[]; prodBranches: string[] };
  /** End-to-end tasks: commands the agent may run and the independent verification per repo. */
  tasks: { testCommands: string[]; verify: Array<{ repo: string; command: string }> };
  /** Repos that must never get LLM traces (NO_LLM_TRACE_REPOS, lowercase globs on the repo name): local copy, no push/PR, filtered patch. */
  noLlmTrace: { patterns: string[] };
  /** Personal daily requested through the office: the git author whose commits are listed (DAILY_GIT_AUTHOR; default `git config --global user.email`). */
  daily: { gitAuthor: string | undefined };
  /** Regex marking a delivery as a failure fix (hotfix, rollback, revert…) in the DORA metrics. */
  dora: { failureRe: string };
  /** Demo mode: fictitious data, no real integration, temporary local database. */
  demo: { on: boolean; lang: 'pt-BR' | 'en' };
  /** Language of the texts the deck writes by itself (agent answers, GitHub texts, alerts, incident timelines). */
  contentLang: ContentLang;
  /** Activities (post-its): reminder hours and the optional ntfy topic (AGENT_BOARD_NTFY) that also gets them. */
  activities: { rules: NotifyRules; ntfy: string | undefined; desktop: 'os' | 'off'; toastAppId: string | undefined };
  /** Real-time infrastructure (read-only): providers, alert thresholds and the automatic incident rule. */
  infra: {
    pollSec: number; cpuWarn: number; cpuCrit: number; memCrit: number; sustainMin: number;
    autoIncident: 'critical' | 'off'; prodRe: string; lang: 'pt-BR' | 'en';
    digitalocean?: { token: string; tag?: string | undefined } | undefined;
    heroku?: { token: string; apps: string[] } | undefined;
    azure?: { tenantId: string; clientId: string; clientSecret: string; subscriptionId: string; healthApiVersion?: string | undefined } | undefined;
    grafana?: { url: string; token: string } | undefined;
    issabel?: { url: string; token: string; name: string } | undefined;
  };
  /** Read-only panel route (GET /api/panel/issues): optional shared token. */
  panel: { readToken: string | undefined };
  /** Office: agents with a role, budget and ledger, commanded only by the owner through chat. */
  office: {
    enabled: boolean; ownerId: string | undefined; agentsDir: string; mcpConfigFile: string;
    channels: Array<{ role: string; id: string }>; personaWebhooks: Array<{ role: string; url: string }>;
    debriefInbox?: string | undefined; digestTimes: string[];
    maxRunsPerAgentDay?: number | undefined; maxUsdPerAgentMonth?: number | undefined;
    engine: 'session' | 'api'; ledgerDays: number; auditDays: number; pollSec: number;
    /** Approve from the phone: owner reactions on a private channel (polled over REST). Off by default. */
    approvals: { enabled: boolean; channelId: string | undefined; ttlHours: number; mergeReady: boolean };
    /** Owner reactions (✅ approve plan, 🗑️ discard, 🚀 open the draft PR) and replies in the thread of delegated work. */
    runReactions: boolean;
    /** Private output folder (outside git) for the docs and runbook executors: files are applied only here, with a backup first. */
    outputDir: string;
  };
  /** Review routing by risk: critical path globs and score thresholds. */
  risk: { criticalPaths: string[]; highScore: number; mediumScore: number; hotMinPrs: number; newAuthorPrs: number };
  /** Authorize merge from the deck: off unless MERGE_AUTHORIZE=on. method 'repo' = the repository default. */
  merge: { enabled: boolean; method: 'repo' | 'squash' | 'merge' | 'rebase' };
  /** Traceability: how far back a deploy is a suspect, and which repos belong to which service. */
  trace: { suspectHours: number; serviceRepos: Array<{ service: string; repos: string[] }> };
  /** Weekly report: Monday HH:MM (local); undefined = no notification. */
  report: { notifyAt: string | undefined };
  /** Flow health: WIP limit per person (undefined = off) and stale-PR thresholds. */
  flow: { wipLimit: number | undefined; stalePercentile: number; staleMinSamples: number; staleFallbackHours: number; staleNotify: boolean };
  /** CI health (GitHub Actions): repos (empty = those seen in the PRs), polling and warning thresholds. */
  ci: { repos: string[]; pollMin: number; lookbackDays: number; failRateWarn: number; flakyWarn: number };
  /** SLOs and error budget: definitions file (undefined = off) and the optional Prometheus source. */
  slo: { file: string | undefined; pollMin: number; freezeAt: number; prometheus: { url: string; token: string | undefined } | undefined };
  /** Inbound webhooks: second listener on 127.0.0.1 (undefined port = off). */
  webhooks: { port: number | undefined; githubSecret: string | undefined; secret: string | undefined; sigHeader: string };
  /** Service catalog file (undefined = off). */
  catalog: { file: string | undefined };
  /** Dependency and secret-scanning health (read-only). */
  deps: { pollMin: number; warnSeverity: 'critical' | 'high' | 'medium' | 'low'; releaseStaleDays: number };
  /** FinOps: AI cost from the deck itself; cloud billing is read-only and opt-in. */
  finops: {
    cloudBilling: boolean; aiBudgetUsd?: number | undefined; cloudBudget?: number | undefined; currency: string; alertPcts: number[];
    manual: Array<{ label: string; amount: number }>;
    pollHours: number; azureApiVersion: string;
  };
  /** Learning themes (by theme, never by person). */
  learning: { windowDays: number; minEvidence: number };
}

/** Test/build commands the agent may run in the worktree (prefixes; the rest is denied). */
export const DEFAULT_TASK_COMMANDS = [
  'npm test', 'npm run test', 'npm run lint', 'npm run typecheck', 'npm run build', 'pnpm test', 'yarn test', 'npx vitest',
  'dotnet build', 'dotnet test', 'mvn test', './mvnw test', 'gradle test', './gradlew test', 'go test', 'pytest', 'bundle exec rspec',
];

/** Monta a connection string no formato mongodb+srv (MONGO_URI tem prioridade). */
export function buildMongoUri(e: RawEnv): string | undefined {
  if (e.MONGO_URI) return e.MONGO_URI;
  const cluster = e.MONGO_DATABASE_CLUSTERNAME ?? e.MONGO_DATABASE_CUSTERNAME;
  const { MONGO_DATABASE_NAME: db, MONGO_DATABASE_USER: user, MONGO_DATABASE_PASS: pass } = e;
  if (!db || !user || !pass || !cluster) return undefined;
  return `mongodb+srv://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${cluster}.mongodb.net/${db}?retryWrites=true&w=majority`;
}

export const parseConfig = (env: NodeJS.ProcessEnv = process.env): Config => demoConfig(parseConfigRaw(env));

function parseConfigRaw(env: NodeJS.ProcessEnv): Config {
  const e = EnvSchema.parse(env);
  const legacyDb = e.MONGO_LEGACY_PR_DATABASE;
  const legacyCol = e.MONGO_LEGACY_PR_COLLECTION;
  const skills: Config['skills'] = {};
  for (const { key, value } of pairs(e.SKILL_NAMES, ',', '=')) {
    if ((SKILL_ROLES as readonly string[]).includes(key) && value !== key) skills[key as SkillRole] = value;
  }
  // CONTENT_LANG (INFRA_LANG is the older name); the demo follows DEMO_LANG.
  const isDemo = e.DEMO === '1' || e.DEMO === 'true';
  const contentLang = isDemo ? parseLang(e.DEMO_LANG, 'pt-BR') : parseLang(e.CONTENT_LANG ?? e.INFRA_LANG, 'en');
  if (e.WEBHOOKS_PORT !== undefined && e.WEBHOOKS_PORT === e.AGENT_BOARD_PORT) throw new Error('WEBHOOKS_PORT must differ from AGENT_BOARD_PORT');
  const webhooksPort = e.WEBHOOKS_PORT;
  return {
    port: e.AGENT_BOARD_PORT,
    webDevPort: e.AGENT_BOARD_WEB_DEV_PORT,
    approvalWait: e.AGENT_BOARD_APPROVAL_WAIT,
    mongo: {
      uri: buildMongoUri(e),
      dbName: e.MONGO_DATABASE_NAME,
      legacyPr: legacyDb && legacyCol ? { db: legacyDb, collection: legacyCol } : undefined,
      storage: e.STORAGE === 'auto' ? 'sqlite' : e.STORAGE,
      sqliteFile: e.AGENT_BOARD_DB ?? path.join(os.homedir(), '.agent-board', 'data.db'),
    },
    github: {
      token: e.GITHUB_TOKEN, org: e.GITHUB_ORG, login: e.GITHUB_LOGIN, boardRepo: e.GITHUB_BOARD_REPO,
      team: pairs(e.TEAM_GITHUB_LOGINS).map(p => ({ login: p.key, name: p.value })),
    },
    discord: {
      token: e.DISCORD_BOT_TOKEN, guildId: e.DISCORD_GUILD_ID, dailyChannelId: e.DISCORD_DAILY_CHANNEL_ID,
      watchChannels: pairs(e.DISCORD_WATCH_CHANNELS).map(p => ({ label: p.key, id: p.value })),
      myUserId: e.DISCORD_MY_USER_ID, myRoleIds: list(e.DISCORD_MY_ROLE_IDS),
      team: pairs(e.TEAM_DISCORD_MEMBERS).map(p => ({ id: p.key, name: p.value })),
    },
    slack: {
      token: e.SLACK_BOT_TOKEN, dailyChannelId: e.SLACK_DAILY_CHANNEL_ID,
      watchChannels: pairs(e.SLACK_WATCH_CHANNELS).map(p => ({ label: p.key, id: p.value })),
      myUserId: e.SLACK_MY_USER_ID, myGroupIds: list(e.SLACK_MY_GROUP_IDS),
      team: pairs(e.TEAM_SLACK_MEMBERS).map(p => ({ id: p.key, name: p.value })),
    },
    // CHAT_PROVIDER picks one explicitly; otherwise whichever has a token (Discord first, as before).
    chatProvider: e.CHAT_PROVIDER ?? (e.DISCORD_BOT_TOKEN ? 'discord' : e.SLACK_BOT_TOKEN ? 'slack' : undefined),
    trackers: {
      jira: e.JIRA_BASE_URL && e.JIRA_EMAIL && e.JIRA_API_TOKEN ? {
        baseUrl: e.JIRA_BASE_URL, email: e.JIRA_EMAIL, token: e.JIRA_API_TOKEN, jql: e.JIRA_JQL, deployDateField: e.JIRA_DEPLOY_DATE_FIELD,
        projectKeys: list(e.JIRA_PROJECT_KEYS).map(k => k.toUpperCase()),
      } : undefined,
      linear: e.LINEAR_API_KEY ? {
        apiKey: e.LINEAR_API_KEY, teamKeys: list(e.LINEAR_TEAM_KEYS).map(k => k.toUpperCase()),
        dueDateIsDeploy: /^(1|true|yes)$/i.test(e.LINEAR_DUE_DATE_IS_DEPLOY ?? ''),
      } : undefined,
    },
    paths: {
      featMaps: pairs(e.FEAT_MAPS, ';', '=').map(p => ({ name: p.key, path: p.value })),
      skillsKit: e.SKILLS_KIT_PATH,
      worktrees: e.WORKTREES_DIR ?? path.join(os.homedir(), '.agent-board', 'worktrees'),
      repos: pairs(e.REPOS, ';', '=').map(p => ({ slug: p.key, path: p.value })),
      reposRoot: e.REPOS_ROOT ?? path.dirname(CONFIG_ROOT),
      runs: path.join(os.homedir(), '.agent-board', 'runs'),
    },
    limits: {
      maxConcurrent: e.MAX_CONCURRENT_SESSIONS,
      timeoutMin: e.SESSION_TIMEOUT_MIN,
      maxDailyRuns: e.MAX_DAILY_RUNS,
      pollIntervalMin: e.POLL_INTERVAL_MIN,
    },
    skills,
    featMapRoutes: pairs(e.FEAT_MAP_ROUTES, ';', '=').map(p => ({ name: p.key, patterns: list(p.value, '|') })),
    featContextTokens: e.FEAT_CONTEXT_TOKENS,
    agentModels: {
      review: e.AGENT_MODEL_REVIEW ?? 'sonnet', task: e.AGENT_MODEL_TASK ?? 'sonnet',
      triage: e.AGENT_MODEL_TRIAGE ?? 'haiku', taskHigh: e.AGENT_MODEL_TASK_HIGH ?? 'opus',
    },
    agentKitMode: !!e.SKILLS_KIT_PATH && e.AGENT_KIT_MODE !== 'off',
    dispatchIntervalSec: e.DISPATCH_INTERVAL_SEC,
    maskExtraPatterns: list(e.MASK_EXTRA_PATTERNS, ';;'),
    team: { tzOffsetMin: e.TEAM_TZ_OFFSET_MIN, holidays: new Set(list(e.HOLIDAYS)) },
    queueTypeOrder: e.QUEUE_TYPE_ORDER,
    prsLookbackDays: e.PRS_LOOKBACK_DAYS,
    deploy: {
      projects: list(e.GITHUB_PROJECTS).map(Number).filter(n => Number.isInteger(n) && n > 0),
      dateField: safeRegex(e.DEPLOY_DATE_FIELD ?? 'deploy'),
      lookbackDays: e.DEPLOY_LOOKBACK_DAYS,
      baseBranches: list(e.DEPLOY_BASE_BRANCHES),
      // A merge into one of these = in production: the card becomes "In production" and leaves tracking.
      prodBranches: list(e.DEPLOY_PROD_BRANCHES ?? 'production,production-*'),
    },
    tasks: {
      testCommands: e.TASK_TEST_COMMANDS ? list(e.TASK_TEST_COMMANDS) : DEFAULT_TASK_COMMANDS,
      verify: pairs(e.TASK_VERIFY, ';', '=').map(p => ({ repo: p.key, command: p.value })),
    },
    noLlmTrace: { patterns: parseTracePatterns(e.NO_LLM_TRACE_REPOS ?? DEFAULT_NO_LLM_TRACE) },
    daily: { gitAuthor: e.DAILY_GIT_AUTHOR?.trim() || undefined },
    dora: { failureRe: validRegex(e.DORA_FAILURE_RE) ?? DEFAULT_FAILURE_RE },
    demo: { on: e.DEMO === '1' || e.DEMO === 'true', lang: (e.DEMO_LANG ?? '').toLowerCase().startsWith('en') ? 'en' : 'pt-BR' },
    contentLang,
    activities: { rules: parseNotifyRules(e.ACTIVITY_NOTIFY_HOURS), ntfy: e.AGENT_BOARD_NTFY, desktop: e.AGENT_BOARD_DESKTOP, toastAppId: e.AGENT_BOARD_TOAST_APPID },
    infra: {
      pollSec: e.INFRA_POLL_SEC, cpuWarn: e.INFRA_CPU_WARN, cpuCrit: e.INFRA_CPU_CRIT, memCrit: e.INFRA_MEM_CRIT, sustainMin: e.INFRA_SUSTAIN_MIN,
      lang: contentLang,
      autoIncident: e.INFRA_AUTO_INCIDENT, prodRe: validRegex(e.INFRA_PROD_RE) ?? '\\b(prod|production|prd)\\b',
      digitalocean: e.DIGITALOCEAN_TOKEN ? { token: e.DIGITALOCEAN_TOKEN, tag: e.DIGITALOCEAN_TAG } : undefined,
      heroku: e.HEROKU_API_KEY ? { token: e.HEROKU_API_KEY, apps: list(e.HEROKU_APPS) } : undefined,
      azure: e.AZURE_TENANT_ID && e.AZURE_CLIENT_ID && e.AZURE_CLIENT_SECRET && e.AZURE_SUBSCRIPTION_ID
        ? { tenantId: e.AZURE_TENANT_ID, clientId: e.AZURE_CLIENT_ID, clientSecret: e.AZURE_CLIENT_SECRET, subscriptionId: e.AZURE_SUBSCRIPTION_ID, healthApiVersion: e.AZURE_HEALTH_API_VERSION }
        : undefined,
      grafana: e.GRAFANA_URL && e.GRAFANA_TOKEN ? { url: e.GRAFANA_URL, token: e.GRAFANA_TOKEN } : undefined,
      issabel: e.ISSABEL_URL && e.ISSABEL_TOKEN ? { url: e.ISSABEL_URL, token: e.ISSABEL_TOKEN, name: e.ISSABEL_NAME ?? 'issabel-prod' } : undefined,
    },
    panel: { readToken: e.PANEL_READ_TOKEN },
    office: {
      enabled: /^(1|true|yes)$/i.test(e.OFFICE_ENABLED ?? ''),
      ownerId: e.OFFICE_OWNER_CHAT_USER_ID ?? e.DISCORD_MY_USER_ID,
      agentsDir: path.resolve(CONFIG_ROOT, e.OFFICE_AGENTS_DIR ?? path.join('office', 'local', 'agentes')),
      mcpConfigFile: path.resolve(CONFIG_ROOT, e.OFFICE_MCP_CONFIG ?? path.join('office', 'local', 'mcp.json')),
      channels: pairs(e.OFFICE_CHANNELS, ';', '=').map(p => ({ role: p.key, id: p.value })),
      personaWebhooks: pairs(e.OFFICE_PERSONA_WEBHOOKS, ';', '=').map(p => ({ role: p.key, url: p.value })),
      debriefInbox: e.OFFICE_DEBRIEF_INBOX ? path.resolve(CONFIG_ROOT, e.OFFICE_DEBRIEF_INBOX) : undefined,
      digestTimes: e.OFFICE_DIGEST_TIMES === undefined ? ['09:00', '13:00', '17:00'] : list(e.OFFICE_DIGEST_TIMES).filter(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)),
      maxRunsPerAgentDay: e.OFFICE_MAX_RUNS_PER_AGENT_DAY,
      maxUsdPerAgentMonth: e.OFFICE_MAX_USD_PER_AGENT_MONTH,
      engine: e.OFFICE_ENGINE,
      ledgerDays: e.OFFICE_LEDGER_DAYS,
      auditDays: e.OFFICE_AUDIT_DAYS,
      pollSec: e.OFFICE_POLL_SEC,
      approvals: {
        enabled: e.OFFICE_APPROVALS === 'on', channelId: e.OFFICE_APPROVALS_CHANNEL_ID,
        ttlHours: e.OFFICE_APPROVALS_TTL_HOURS, mergeReady: e.OFFICE_APPROVALS_MERGE_READY === 'on',
      },
      runReactions: e.OFFICE_RUN_REACTIONS === 'on',
      outputDir: path.resolve(CONFIG_ROOT, e.OFFICE_OUTPUT_DIR ?? path.join(os.homedir(), '.agent-board', 'office', 'output')),
    },
    risk: {
      criticalPaths: list(e.RISK_CRITICAL_PATHS, ';'), highScore: e.RISK_HIGH_SCORE, mediumScore: e.RISK_MEDIUM_SCORE,
      hotMinPrs: e.RISK_HOT_MIN_PRS, newAuthorPrs: e.RISK_NEW_AUTHOR_PRS,
    },
    merge: { enabled: e.MERGE_AUTHORIZE === 'on', method: e.MERGE_METHOD },
    trace: {
      suspectHours: e.TRACE_SUSPECT_HOURS,
      serviceRepos: pairs(e.TRACE_SERVICE_REPOS, ';', '=').map(p => ({ service: p.key, repos: list(p.value, '|') })),
    },
    report: { notifyAt: e.REPORT_NOTIFY_AT && /^([01]\d|2[0-3]):[0-5]\d$/.test(e.REPORT_NOTIFY_AT) ? e.REPORT_NOTIFY_AT : undefined },
    flow: {
      wipLimit: e.WIP_LIMIT_PER_PERSON, stalePercentile: e.STALE_PR_PERCENTILE,
      staleMinSamples: e.STALE_PR_MIN_SAMPLES, staleFallbackHours: e.STALE_PR_FALLBACK_HOURS,
      staleNotify: e.STALE_PR_NOTIFY === 'on',
    },
    ci: {
      repos: list(e.CI_REPOS), pollMin: e.CI_POLL_MIN, lookbackDays: e.CI_LOOKBACK_DAYS,
      failRateWarn: e.CI_FAIL_RATE_WARN, flakyWarn: e.CI_FLAKY_WARN,
    },
    slo: {
      file: e.SLO_FILE ? path.resolve(CONFIG_ROOT, e.SLO_FILE) : undefined, pollMin: e.SLO_POLL_MIN, freezeAt: e.SLO_FREEZE_AT,
      prometheus: e.PROMETHEUS_URL ? { url: e.PROMETHEUS_URL.replace(/\/+$/, ''), token: e.PROMETHEUS_TOKEN } : undefined,
    },
    webhooks: {
      port: webhooksPort, githubSecret: e.WEBHOOKS_GITHUB_SECRET, secret: e.WEBHOOKS_SECRET, sigHeader: e.WEBHOOKS_SIG_HEADER,
    },
    catalog: { file: e.CATALOG_FILE ? path.resolve(CONFIG_ROOT, e.CATALOG_FILE) : undefined },
    deps: { pollMin: e.DEPS_POLL_MIN, warnSeverity: e.DEPS_WARN_SEVERITY, releaseStaleDays: e.DEPS_RELEASE_STALE_DAYS },
    finops: {
      cloudBilling: e.FINOPS_CLOUD_BILLING === 'on',
      aiBudgetUsd: e.FINOPS_AI_BUDGET_USD_MONTH, cloudBudget: e.FINOPS_CLOUD_BUDGET_MONTH,
      currency: e.FINOPS_CURRENCY,
      alertPcts: list(e.FINOPS_ALERT_PCTS).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 500),
      manual: pairs(e.FINOPS_MANUAL_COSTS, ';', '=')
        .map(p => ({ label: p.key, amount: Number(p.value) }))
        .filter(m => m.label && Number.isFinite(m.amount) && m.amount >= 0),
      pollHours: e.FINOPS_POLL_HOURS, azureApiVersion: e.AZURE_COST_API_VERSION,
    },
    learning: { windowDays: e.LEARNING_WINDOW_DAYS, minEvidence: e.LEARNING_MIN_EVIDENCE },
  };
}

/** In demo mode no real integration is used, even if .env has tokens. */
export function demoConfig(c: Config): Config {
  if (!c.demo.on) return c;
  return {
    ...c,
    mongo: { ...c.mongo, uri: undefined, legacyPr: undefined, storage: 'sqlite', sqliteFile: process.env.AGENT_BOARD_DB ?? path.join(os.tmpdir(), 'agent-board-demo', 'data.db') },
    github: { ...c.github, token: undefined, org: undefined },
    discord: { ...c.discord, token: undefined },
    slack: { ...c.slack, token: undefined },
    office: { ...c.office, enabled: false, approvals: { ...c.office.approvals, enabled: false } },
    catalog: { file: undefined },
    finops: { ...c.finops, cloudBilling: false },
    trackers: {},
    infra: { ...c.infra, digitalocean: undefined, heroku: undefined, azure: undefined, grafana: undefined, issabel: undefined },
    paths: { ...c.paths, featMaps: [] },
    merge: { ...c.merge, enabled: false },
    webhooks: { ...c.webhooks, port: undefined },
    ci: { ...c.ci, repos: [] },
    slo: { ...c.slo, file: undefined, prometheus: undefined },
  };
}

function validRegex(src: string | undefined): string | undefined {
  if (!src) return undefined;
  try { new RegExp(src, 'i'); return src; } catch { return undefined; }
}
