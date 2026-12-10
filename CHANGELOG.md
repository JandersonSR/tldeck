# Changelog

Format based on [Keep a Changelog](https://keepachangelog.com/). Versions follow [SemVer](https://semver.org/).

## [Unreleased]

### Added
- **Office as coordinator** (needs the office on): cards get an `executor` (`resposta`, `tarefa`, `review`, `daily`, `digest_daily`, `docs`, `runbook`), a `repo:<name>` token and `gatilhos.prefixos`; routing stays deterministic and the bot's managed-role mention counts as a mention. The office delegates to the deck's agents (`deck_agent_requests` with `source.kind = 'chat'`) and reports each new state once in the thread by polling (plan ready, needs you, ready, PR opened, failed, review done). The owner can react on the office's own message (`OFFICE_RUN_REACTIONS`, default on): ✅ approve the plan, 🗑️ discard, 🚀 open the DRAFT PR (never merge, never on no-LLM-trace repos, non-git workspaces or production bases), and reply in the thread (answers the triage or becomes approval notes). `daily` and `digest_daily` run only on request, without tools (`DAILY_GIT_AUTHOR`, `SKILL_NAMES=daily=…,dailyDigest=…`). `docs` and `runbook` write into a private folder outside git (`OFFICE_OUTPUT_DIR`, doctor check), auto-approved when low risk, with a backup before overwriting; a runbook only documents, never executes. Nothing is ever attached to Discord, only paths. Example cards: dev, revisor-pr, daily, daily-digest, docs, runbook. ADR 0041.
- **No-LLM-trace repositories** (`NO_LLM_TRACE_REPOS`, empty by default; the list lives only in your `.env`): tasks on them (also those started from the deck) run in a local copy (`git archive` + a fresh `git init`, no remote) and the official clone is only read. PR, push and apply are refused (409). The result is a `.patch` without `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.cursor/` and `.cursorrules`, with warnings for possible LLM traces in the added lines, shown in the task detail. The PENDING review of these repos loses the "Automatic pre-review (agent)" header. A doctor check warns when the list is empty and the office is on. ADR 0042.
- **Service catalog** (`G B`, optional, `CATALOG_FILE`, see `docs/catalog.example.json`): a local JSON file with services, owning team or role (never a person), repos, tier, runbook and dependencies. Traceability, SLOs and incidents use it (service chips with tier and runbook), `TRACE_SERVICE_REPOS` keeps working and is merged with it, and an invalid file raises an attention item. ADR 0035. `GET /api/catalog`, `/api/catalog/service/:id`, `/api/catalog/lookup`.
- **Dependency and secret health** (*Catalog → Dependency health*, read-only, needs `GITHUB_TOKEN`): open Dependabot alerts by severity, open secret scanning alerts (counts only, values are never read), last release and open update PRs per repo; 403/404 show as *not available*. Alerts for critical findings and for new secret alerts. `DEPS_POLL_MIN`, `DEPS_WARN_SEVERITY`, `DEPS_RELEASE_STALE_DAYS`. ADR 0036. `GET /api/deps`, `POST /api/deps/refresh`.
- **FinOps** (*Metrics → Costs*): AI cost from the deck's own runs and office ledger (by kind, never by person), opt-in read-only cloud billing (`FINOPS_CLOUD_BILLING=on`: DigitalOcean `billing:read`, Azure Cost Management Reader; Heroku stays manual through `FINOPS_MANUAL_COSTS`), monthly projection, budgets and alerts (`FINOPS_AI_BUDGET_USD_MONTH`, `FINOPS_CLOUD_BUDGET_MONTH`, `FINOPS_CURRENCY`, `FINOPS_ALERT_PCTS`, `FINOPS_POLL_HOURS`, `AZURE_COST_API_VERSION`). No currency conversion. ADR 0037. `GET /api/finops`, `POST /api/finops/refresh`.
- **Phone approvals** (off by default, `OFFICE_APPROVALS`, needs the office on): *Needs you* items are posted to a private Discord channel (`OFFICE_APPROVALS_CHANNEL_ID`); only the owner's reactions count (✅ done, 🗑 dismiss, ⏸ pause the agent), read by polling, idempotent and audited. PRs ready to merge are announced with a link only. Merging is never possible from the phone. `OFFICE_APPROVALS_TTL_HOURS`, `OFFICE_APPROVALS_MERGE_READY`. ADR 0038. `GET /api/approvals`.
- **`npx tldeck` and Docker, prepared and not published:** a `tldeck` bin (`start`, `doctor`, `demo`, `--env`, `--config-root`, `--online`), `TLDECK_CONFIG_ROOT`, a `Dockerfile` and `compose.yaml` that publish the port on `127.0.0.1` only. The package stays `private`. The image has no `gh` or `claude` CLI, so agent runs are not available in it. `npm run pack:check`. ADR 0039.
- **Learning themes** (*Metrics → Learning themes* and a section in the weekly report): study topics grouped by theme from accepted review findings, incidents and postmortem lessons, with trend and evidence. Never by person. `LEARNING_WINDOW_DAYS`, `LEARNING_MIN_EVIDENCE`. ADR 0040. `GET /api/learning`.
- **Review routed by risk:** every open PR gets a deterministic risk score (size, number of files, files that change often or appeared in past incidents, production base, critical paths, several features at once, new author) with its factors listed. High risk goes to the owner; medium and low to peer review plus the AI pre-review. A risk badge shows on reviews and on PRs and deploys. Tuned by `RISK_CRITICAL_PATHS`, `RISK_HIGH_SCORE`, `RISK_MEDIUM_SCORE`, `RISK_HOT_MIN_PRS`, `RISK_NEW_AUTHOR_PRS`. `GET /api/risk`, `GET /api/risk/pr`.
- **Authorize merge** (off by default, `MERGE_AUTHORIZE=on`; `MERGE_METHOD`): a button on PRs and deploys, owner click only. The server re-reads the PR from GitHub and checks it is open, not a draft, approved, green and mergeable, then issues a single-use token (5 minutes) bound to the head SHA; the merge call carries that SHA. Never a production base, never from an agent or in the demo, and every attempt is audited (`deck_merge_audit`). ADR 0032. `GET /api/merge/check`, `GET /api/merge/candidates`, `GET /api/merge/audit`, `POST /api/merge`.
- **Traceability** (`G L`): follow an issue to its PRs, deploy, incidents, lessons and decisions, or an incident back to its suspect PRs (merged shortly before it, `TRACE_SUSPECT_HOURS`, `TRACE_SERVICE_REPOS`), with *Mark as cause*; the *Areas* tab shows which parts of the code recur in incident causes. `GET /api/trace/issue`, `/api/trace/incident/:id`, `/api/trace/areas`.
- **Weekly report and kaizen** (`G K`): deliveries, DORA with the change against the previous week, risks, incidents, open decisions and up to 3 improvement proposals (flow bottleneck, recurring review finding, recurring incident). *Adopt as decision* creates a decision with an owner and a date, and the report later follows up whether its metric improved. Markdown copy and download; optional notification on Mondays (`REPORT_NOTIFY_AT`). `GET /api/report/weekly`, `/api/report/weekly.md`, `POST /api/report/kaizen/:id/adopt`.
- **WIP and stale PRs** (*Metrics → Flow health*): open PRs per person above `WIP_LIMIT_PER_PERSON` (alphabetical, never a ranking) and PRs waiting longer than the p85 of their own status history (`STALE_PR_PERCENTILE`, `STALE_PR_MIN_SAMPLES`, `STALE_PR_FALLBACK_HOURS`), with alerts. `GET /api/flow`.
- **CI health** (*Metrics → CI health*): from GitHub Actions, read-only; per workflow p50/p85 duration and queue time, failure rate and flaky reruns. `CI_REPOS`, `CI_POLL_MIN`, `CI_LOOKBACK_DAYS`, `CI_FAIL_RATE_WARN`, `CI_FLAKY_WARN`. `GET /api/ci`, `POST /api/ci/refresh`.
- **SLOs and error budget** (*Metrics → SLOs*): SLOs in a local JSON file (`SLO_FILE`, see `docs/slo.example.json`) computed from Prometheus (or a Grafana datasource), incidents or infra alerts: budget consumed, burn rate, a freeze signal at `SLO_FREEZE_AT` and an alert when the budget burns. `SLO_POLL_MIN`, `PROMETHEUS_URL`, `PROMETHEUS_TOKEN`. `GET /api/slo`.
- **Inbound webhooks** (off by default, `WEBHOOKS_PORT`): a second listener on `127.0.0.1` for GitHub, Grafana, the office and generic senders, signed with HMAC-SHA256 (`WEBHOOKS_GITHUB_SECRET`, `WEBHOOKS_SECRET`, `WEBHOOKS_SIG_HEADER`). A valid request only triggers a refresh; payloads are never stored or acted upon. ADR 0033.
- **`GET /api/attention`:** one list of what needs you (WIP over the limit, stale PRs, PRs ready to merge, failing or flaky CI, SLO burning or exhausted, high-risk PRs for the owner), shown in the *Attention* block on Today. ADR 0034.
- **Agent office MVP** (optional, off by default, `OFFICE_ENABLED`): agents defined by cards (`OFFICE_AGENTS_DIR`) answer the owner in Discord threads, lowest level only (read-only `Read`/`Grep`/`Glob`, MCP allowlists). Only the owner commands; deterministic routing by mention, `agent:<id>` token or channel role; prompt-injection detector and untrusted envelopes; per-agent budget, ledger, append-only audit, *Needs you* items, andon cord with an `office_andon` alert, thumbs up/down feedback, and a digest at `OFFICE_DIGEST_TIMES`. New *Office* screen (`G O`). The chat write path is a separate client limited to `OFFICE_CHANNELS` (ADR 0030). No merge, ever.
- **`npm run doctor`:** checks Node, SQLite, storage, tokens (present/missing and kind, never values; `--online` validates GitHub and Discord) and the office setup; also warns at startup.
- **`npm run migrate:mongo-to-sqlite`:** copies the deck's own collections from MongoDB into the SQLite file; dry run by default, `--apply` only inserts what is missing (ADR 0031).
- **Panel route:** `GET /api/panel/issues` for the deploy panel, protected by `PANEL_READ_TOKEN` (`x-panel-token`), without internal fields.
- **Agent office (design only):** proposal to run the background agents as single-owner "employees" with agent cards, autonomy levels, a deterministic *Needs you* digest, a ledger and an audit log. No automatic merge ever: the highest level only asks for *Authorize merge*, bound to the head SHA. Docs in `docs/agent-office/`, ADR 0029, planned `OFFICE_*` variables in `.env.example`. Local databases, real agent cards and private notes are git-ignored.
- **Send to agents:** a paper-plane button on My queue issues and on Activity post-its sends the item to the agents with your instruction. Haiku triage without tools (repository, kind, risk, priority, acceptance criteria, or a question back to you), a priority queue and a dispatcher that starts the usual task flow when a slot is free. Only what you sent runs (`deck_agent_requests`). Optional plan auto-approval for low-risk, non-production work. Activities move to *Doing* and get the PR link. New `AGENT_MODEL_TRIAGE`, `AGENT_MODEL_TASK_HIGH`, `DISPATCH_INTERVAL_SEC`.
- **Kit mode:** task runs load a skills kit's `claude/CLAUDE.md` and `claude/agents/*.md` subagents (`--append-system-prompt`, `--agents`) while staying isolated (`AGENT_KIT_MODE`).
- **Alerts everywhere:** one alert hub for agents and activities with a native desktop notification on the machine running the deck (Windows toast, macOS, Linux; works with the browser closed; `AGENT_BOARD_DESKTOP`, `AGENT_BOARD_TOAST_APPID`), ntfy on the phone and the screen (`GET /api/alerts`), with quiet hours and de-duplication. *Settings → Notifications* shows the channels and sends a test.
- **Activities** (`G W`): your week as post-its, one column per day (Mon–Sun), with the open ones from earlier weeks on top. Each activity has a date, optional start time, optional deadline in hours (e.g. done within 4 h, counted from the start time or from *Start*), priority, color and notes. Priority activities get 2 reminders the day before and one every hour on the date (and after it, while overdue) until marked done; a deadline in hours alerts when it runs out. Reminders show as a toast and a desktop notification, and go to the ntfy topic when `AGENT_BOARD_NTFY` is set (`ACTIVITY_NOTIFY_HOURS` sets the hours). Stored in `deck_activities`.
- **Share on the deploy panel:** in PRs and deploys, *Show on the deploy panel* marks an issue (and its PRs) so the shared `pr-deploy-panel` shows it next to its own issues, read-only and kept up to date by the deck. New *On the deploy panel* tab.
- **Slack** as the team chat, instead of Discord: daily, blockers and mentions (thread answers count as answered). One chat at a time (`CHAT_PROVIDER`).
- **Jira Cloud and Linear**, read-only: issues assigned to you in your queue, and PRs that mention an issue key grouped under that issue in PRs and deploys, with its title, state and deploy date (a Jira date field or Linear's due date). Track an issue by key or link.
- Chat and trackers are adapters (`sources/chat.ts`, `sources/trackers.ts`); GitHub Issues and Projects keep working as before.
- **Issabel/Asterisk on Infra:** a read-only collector for the PBX (`integrations/issabel-monitor`: Python standard library, systemd, runs as `asterisk`) checks the Asterisk service; recordings saved vs lost (MixMonitor `Cannot open` errors and answered calls in the CDR whose file is missing or empty, with the success rate of the last hour); calls coming in and going out (answered, not answered, busy, failed, and no inbound calls in business hours); trunks and extensions (AMI, read-only); server CPU and memory; disk space and inodes of each partition; MySQL/MariaDB health (service, response time, last CDR) and astdb locks; write permission on today's recordings folder; log errors; the CLI socket and the `asterisk_perm` audit events. The new `issabel` provider (`ISSABEL_URL`, `ISSABEL_TOKEN`, `ISSABEL_NAME`) shows one card per area with each item; critical items open the automatic incident, and a silent collector is itself critical. `--simulate` reproduces the 26/11 recording failure in `/tmp`.

### Fixed
- **Docs-mode runs (docs and runbook):** the implementation prompt no longer asks for tests, test commands and local commits (those runs have no shell); it asks for the documentation files only, and the deck commits what is left in the folder.
- **Agent plans:** a plan whose JSON had raw Windows paths (`C:\Users\…`) failed with "the agent did not return the expected JSON"; the parser now repairs those escapes, and a JSON that does not match the contract says which field broke. The feature context only brings feat-map packs of the target repo (a pack sharing words with the title was noise), and the plan prompt says Bash only runs git (prompt version `t4`).
- **Infra / DigitalOcean rate limit:** the provider follows the `ratelimit-*` headers. After a 429, or with fewer than 150 requests left in the hour, it stops calling until the reset and the Infra screen keeps the last reading with a warning instead of the error. It reads less: droplet metrics every 5 min (was every poll), app health every 2 min (was 1), lists at most once a minute. With many droplets/apps, every interval stretches to stay within ~1,500 requests/hour (4× slower when the token is almost out because of other users).
- Slack, Linear and Jira tokens are masked like the other secrets.
- **Infra filters:** one tab per active provider (with its resource count and read health), filter by name, state (several at once) and kind, and sort by state, name, CPU or memory. Alerts and the timeline follow the chosen provider.
- **What runs each app:** Heroku dynos per process type (how many are up, size) and DigitalOcean App Platform components (instance size and count).
- **Agents by tool:** Claude Code and Cursor apart (All · Claude Code · Cursor, with counts) on the board and the task view. The demo has a Cursor session too.
- **Queue screen** (`G Q`): tickets, bugs, fixes, tasks and other items assigned to you or mentioning you, one tab per type in priority order, with filters by text, origin and unanswered mentions, three sort orders, and *Open incident* on any issue. *My queue* on Today links to it (*See all*).
- **DigitalOcean app CPU and memory** (with `monitoring:read`), read at most every 5 minutes; without the scope the provider shows *partial* and the cards show sizes instead.

### Changed
- **`STORAGE=auto` is always SQLite.** MongoDB is used only with `STORAGE=mongo` (ADR 0031, amends 0022).
- DigitalOcean deployments are fetched again only when an app's deploy changes (fewer requests against the 5,000/hour limit).
- **Code and data in English.** Comments, test names, log and error messages, agent prompts and the interface's source texts are now in English; the Portuguese interface comes from `i18n-pt.ts`. Fixed server errors are still shown in Portuguese when that is the language chosen.
- **Collections renamed** from `painel_*` to `deck_*` (`painel_sessoes` → `deck_runs`, `painel_avaliacoes` → `deck_evals`, …). The first start renames them in place, in SQLite and MongoDB; nothing is copied or lost. If both an old and a new collection hold data, the old one is left untouched and a warning is logged.
- **`CONTENT_LANG`** (`en` by default, or `pt-BR`) sets the language of what the deck writes by itself: agent answers, the PENDING review and draft PR bodies, alert titles and incident timelines. It replaces `INFRA_LANG`, which is still accepted. The CI pre-review defaults to English too (`language: pt-BR` to keep Portuguese).
- Review prompt version `r2` and task prompt version `t2` (precision and recall are measured per version).

### Security
- **Runner environment allowlist:** office agents run with only the credentials listed in their card (plus the basic system variables); `ANTHROPIC_API_KEY` only with `OFFICE_ENGINE=api`. Card `${VAR}` expands only `OFFICE_*` variables.

### Added
- **Infra in real time:** DigitalOcean, Heroku, Azure and Grafana read with read-only tokens. Resource status with CPU and memory history, firing alerts (sustained thresholds plus provider alerts), the deploy that may have caused each alert, and a timeline of status changes, alerts and deploys.
- **Incident from an alert:** critical production alerts open a SEV2 incident (at most 5 per hour, can be turned off) and are marked mitigated when the alert clears; any alert becomes an incident in one click.
- **DORA with real deploys:** production deploys from the providers drive deploy frequency, and time to restore counts until mitigation.
- Infra items in the Attention block and an Infra check in Settings.
- **"In production" deploy status:** a PR merged into a production branch (`DEPLOY_PROD_BRANCHES`, default `production,production-*`) becomes *In production*; an issue with every PR delivered and at least one in production does too. *Merged* and *In production* can also be set by hand. A card in production leaves automatic tracking (setting it back to automatic resumes it).

### Fixed
- **Cursor on Windows:** sessions never showed up. Cursor runs hooks through Windows PowerShell 5.1, which puts a UTF-8 BOM in front of stdin (the JSON failed to parse and the hook quit silently) and reads the UTF-8 payload as Windows-1252 (accents arrived as `Ã©`). Both are undone in `lib/encoding.js`; the `/C:/…` workspace path is normalized too.
- **DigitalOcean with a custom-scope token:** a part the token cannot read (e.g. droplets with an `app:read`-only token) no longer fails the whole provider. The rest is read and the provider shows *partial* with the missing scope; it only fails when nothing is readable.

## [0.4.0] - 2026-11-16

### Changed
- **New name: TLDeck** (formerly Agent Board). Environment variables, the data folder and the request header keep the old names for compatibility.
- README rewritten around the problem, a one-minute demo and a "Why not X?" comparison.
- Node.js 22.13 or newer is required (Node 20 reached end of life).

### Added
- **Local SQLite storage by default**; MongoDB becomes optional (`MONGO_URI`).
- **Demo mode** (`npm run demo`): the whole board with fictitious data in English or Portuguese, no integration needed.
- **Background sessions** from Claude Code's agent view (`claude agents`): state, logs, attach command and stop.
- **Staff view:** DORA metrics, incidents with blameless postmortems, team decisions, knowledge concentration (bus factor), product stages with critical path, and a fixed evaluation set measuring what the AI review misses.
- Integration tests on a real database (SQLite always, MongoDB in CI), SQLite × MongoDB parity tests and Playwright end-to-end tests.
- LICENSE, CONTRIBUTING, SECURITY, ROADMAP, issue and pull request templates.

## [0.3.0] - 2026-11-16

### Added
- AI review quality (keep/discard findings, precision per prompt version), team flow metrics, end-to-end tasks from issue to draft PR, CI and an opt-in reusable AI pre-review workflow.
- Interface and README in English and Portuguese.
- Filters by person, team and repository.

## [0.2.0]

### Added
- TypeScript monorepo (Fastify + React): team daily, blockers, queue, pending reviews, PR and deploy tracking, background PR reviews by Claude.

## [0.1.0]

### Added
- Local board for Claude Code and Cursor sessions through hooks (single-file JavaScript server).

[Unreleased]: https://github.com/JandersonSR/tldeck/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/JandersonSR/tldeck/releases/tag/v0.4.0
