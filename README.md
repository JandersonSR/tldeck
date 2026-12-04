# TLDeck

[![CI](https://github.com/JandersonSR/tldeck/actions/workflows/ci.yml/badge.svg)](https://github.com/JandersonSR/tldeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-339933)
![Local-first](https://img.shields.io/badge/runs-only%20on%20your%20machine-555)

**English** · [Português](README.pt-BR.md)

**The local cockpit for Tech Leads who work with AI agents.** Your team, your queue, your deliveries and your AI agents on one screen, with the AI kept under control and measured. It runs only on your machine.

If you lead a team and run Claude Code or Cursor agents in parallel, your day is scattered across Discord, GitHub, terminals and spreadsheets. TLDeck puts it together:

- **Day to day:** the team daily, blockers with how long each one has been open, your queue (bugs, tickets, mentions you have not answered), pending reviews by size and wait time, and an **Attention** block for what is late or stalled.
- **Delivery and reliability:** PR and deploy tracking per issue, team flow, **DORA** metrics, incidents with blameless postmortems, the team's decisions with owner and deadline, and the product split into stages with dependencies, risks and the critical path.
- **AI under control:** every agent session in one place, background PR reviews and tasks from issue to draft PR with a human gate at every step, and the AI **measured** both ways: what it flags for nothing (precision) and what it misses (recall).

![TLDeck: a 15-second tour of the demo](docs/tldeck-tour.en.gif)

## Try it in one minute

Nothing to configure. Needs Node.js 22.13 or newer.

```bash
git clone https://github.com/JandersonSR/tldeck.git
cd tldeck
npm install
npm run demo        # opens on http://127.0.0.1:9999 with fictitious data (-- --pt for Portuguese)
```

The demo uses no real integration, even if you have a `.env`, and keeps its data in a temporary folder.

## Why not X?

Good tools already cover parts of this. Use them if one part is all you need; TLDeck is for the Tech Lead who needs the parts together, locally.

| If you only need… | A good choice | What TLDeck adds |
| --- | --- | --- |
| To manage parallel Claude Code sessions | Claude Code's own agent view (`claude agents`) | Cursor sessions too, approvals from the browser, and those sessions next to your queue, reviews and team (the **Background** tab reads `claude agents`) |
| DORA and engineering metrics across many teams | Apache DevLake, Middleware | Zero setup (local SQLite), incidents linked to the change that caused them, knowledge concentration, decisions and product stages in the same place |
| AI pull request review in CI | PR-Agent, CodeRabbit | Precision and recall measured per prompt version, findings you judge before anything reaches GitHub, and an opt-in CI pre-review that only comments |
| Delivery analytics as a service | LinearB, Swarmia and similar | Runs only on your machine, personal data masked before anything is stored or sent to a model |

## Security and privacy

- The server listens **only on 127.0.0.1**, checks the `Host` header and requires a local `Origin` plus a custom header on every write, so no website you visit can trigger actions.
- **Personal data is masked** (CPF, CNPJ, emails, phones, cards, bank data, income, tokens) before any text goes to a model, to the database or into an error message.
- **Nothing is posted without your click:** draft PRs, pending reviews and stopping an agent always ask for confirmation. The Discord sync is read-only; the optional Office (off by default) writes only to the channels you configure.
- Background agents run isolated from your global settings; review agents are read-only.
- Before using it at work, check that your company allows the AI tools and integrations you turn on. Details in [Privacy and security](#privacy-and-security).

## Contents

1. [What it does](#what-it-does)
2. [How it works](#how-it-works)
3. [Requirements](#requirements)
4. [Install for real](#install-for-real)
5. [Connecting your tools](#connecting-your-tools)
6. [Agent sessions (hooks)](#agent-sessions-hooks)
7. [Background agent runs](#background-agent-runs)
8. [Staff view](#staff-view)
9. [Infra in real time](#infra-in-real-time)
10. [Configuration](#configuration)
11. [Privacy and security](#privacy-and-security)
12. [Language](#language)
13. [Development](#development)
14. [Troubleshooting](#troubleshooting)
15. [Uninstalling](#uninstalling)
16. [Contributing and roadmap](#contributing-and-roadmap)

---

## What it does

| Screen | What you get |
| --- | --- |
| **Today** | Team daily (who posted, low confidence, new blockers), team blockers with how long each one has been open, your queue (bugs, tickets, tasks, mentions you haven't answered), pending reviews by size and wait time, PRs and deploys, live agents, recent agent runs and an **Attention** block (open incidents, late actions, pending postmortems, stalled decisions, late or blocked product stages) |
| **Agents** | One card per Claude Code or Cursor session (a tab for each tool, or both), in columns: *Needs you*, *Ready for review*, *Working*, *Idle and ended*. Approve permission requests, see progress, context use and cost, review the diff and open a draft PR. The **Background** tab lists the Claude Code agent view sessions (`claude agents`): state, what each one is waiting for, logs, the attach command and stop |
| **Queue** | Everything assigned to you or mentioning you (GitHub issues, Jira, Linear and chat mentions), one tab per type in priority order (*Ticket*, *Bug*, *Fix*, *Task*, then the rest, following `QUEUE_TYPE_ORDER`). Filter by title, key or label, origin and unanswered mentions; sort by priority, oldest or longest without update. Start an agent task on a GitHub issue or turn any issue into an incident in one click |
| **PRs and deploys** | Delivery tracking per issue. The PRs linked to each issue are found and updated automatically, from any author and repository, with status from review queue to merge and **in production**, plus the deploy date. A PR merged into a production branch (`DEPLOY_PROD_BRANCHES`, default `production,production-*`) or a status set by hand to *In production* closes the card: automatic tracking stops |
| **Runs** | Background reviews and tasks, with live log, result and the masked prompt. Mark each review finding as kept or discarded; tasks show plan, implementation, verification and diff |
| **Product** | The initiative split into stages with owners (pairs), dependencies, target dates and risks. Progress comes from the linked issues in PRs and deploys; the critical path shows what holds the delivery |
| **Infra** | Servers and apps from DigitalOcean, Heroku, Azure and Grafana in real time: status, CPU and memory, what runs each app (dynos, instance sizes), firing alerts with the deploy that may have caused them, and a timeline. A tab per provider, with filters by name, state and kind and sorting by CPU or memory. Read-only tokens |
| **Incidents** | Incident log with severity, timeline, impact, the changes that caused it, actions with owner and deadline, and a blameless postmortem exported as Markdown |
| **Decisions** | The team's design docs, RFCs and ADRs with status, owner and decide-by date. ADRs in your local clones are imported in one click |
| **Metrics** | **Agents** (time working and waiting on you, cost), **Team** (flow from PR status history), **DORA** (deploy frequency, lead time, change failure rate, time to restore), **Knowledge** (bus factor per repository, who writes and who reviews) and **AI quality** (precision by prompt version plus a fixed evaluation set that measures what the AI misses) |
| **Settings** | Status of every integration, feature RAGs, cost limits and preferences (language, theme, density, editor, desktop notifications) |

Other details:

- Command palette (`Ctrl K`) and keyboard shortcuts for every screen (`?` lists them).
- Light and dark themes, compact or comfortable density.
- Desktop notifications when an agent needs you or is ready for review.
- Every integration is optional. A block without its integration says what is missing and how to set it up.


![TLDeck "Today" screen with sample data](docs/tldeck-today.en.jpg)

*Sample data from the demo. The interface is available in English and Portuguese (press `L` to switch).*

---

## How it works

```
Claude Code / Cursor ──hook──▶ hook.js ──▶ ~/.agent-board/sessions/*.json ──┐
                                                                           ▼
GitHub (GraphQL, polling) ─────────────────────────────▶  apps/server (Fastify, 127.0.0.1)  ──▶  apps/web (React)
Discord (read-only bot, polling) ──────────────────────▶        │                                 in your browser
Feature RAGs (local git clones) ───────────────────────▶        ├─▶ local SQLite file (or MongoDB): board data only
                                                                 └─▶ claude -p (isolated background runs)
```

- **`hook.js`** runs on every agent event and writes the session state to a small JSON file. It never blocks your agent.
- **`apps/server`** reads the sessions, polls GitHub and Discord every few minutes, stores its own data in a local SQLite file (or MongoDB) and runs background reviews.
- **`apps/web`** is a single-page app served by the server.

Design decisions are recorded in [`docs/adr/`](docs/adr/).


---

## Requirements

| Requirement | Needed for | How to check |
| --- | --- | --- |
| Node.js 22.13 or newer | Everything (includes the built-in SQLite) | `node --version` |
| Claude Code and/or Cursor | Agent sessions and background runs | `claude --version` |
| GitHub CLI, logged in | Queue, reviews, PRs, draft PRs | `gh auth status` |
| MongoDB (optional) | Only if you want a shared database; the default is a local SQLite file | A database just for the board |
| A Discord bot (read-only) | Daily, blockers, Discord mentions | See [Discord](#discord) |


---

## Install for real

```bash
git clone https://github.com/JandersonSR/tldeck.git
cd tldeck
npm install
cp .env.example .env      # fill in only what you use; empty = integration off
npm run install-hooks     # Claude Code hooks (see below for Cursor)
npm run build
npm start                 # http://localhost:9999
```

The hooks point to this folder's absolute path. Keep the project in a permanent place, and run `npm run install-hooks` again if you move it.

To add sample agent cards to a real board, run `npm run demo:sessions` in a second terminal. Remove them with `npm run demo:sessions -- --clear`.


---

## Connecting your tools

### GitHub

- Uses `GITHUB_TOKEN` or, if empty, the token from `gh auth token`.
- Set `GITHUB_ORG`, plus `TEAM_GITHUB_LOGINS` to follow your team's PRs.
- Deploy dates come from a GitHub Project field when `GITHUB_PROJECTS` is set and the token has the `read:project` scope (`gh auth refresh -s read:project`). Without it, you type the date on the board.

### Discord

The board syncs Discord through a private bot with **read-only** permissions; the sync never sends messages. The optional [Office](docs/agent-office/README.md) (off by default) is the only part that writes, and only to the channels in `OFFICE_CHANNELS` (threads, reactions, replies). It needs extra permissions (Send Messages, Send Messages in Threads, Create Public Threads, Add Reactions); see the Office guide.

1. Discord Developer Portal → **New Application**.
2. **Bot** tab: **Reset Token** → `DISCORD_BOT_TOKEN`. Turn on **Message Content Intent** and turn off **Public Bot**.
3. **OAuth2 → URL Generator**: scope `bot`, permissions **only** *View Channels* and *Read Message History*.
4. A server admin opens the URL and adds the bot.
5. With Developer Mode on, copy the server, channel and user IDs into `.env` (`DISCORD_GUILD_ID`, `DISCORD_DAILY_CHANNEL_ID`, `DISCORD_WATCH_CHANNELS`, `DISCORD_MY_USER_ID`, `TEAM_DISCORD_MEMBERS`).

### Slack (instead of Discord)

The same blocks (team daily, blockers, mentions in your queue) can read Slack. One chat at a time: Slack is used when only `SLACK_BOT_TOKEN` is set, or with `CHAT_PROVIDER=slack`.

1. api.slack.com/apps → **Create New App** in your own workspace (an internal app; Slack's stricter history limits apply only to apps distributed outside the Marketplace).
2. **OAuth & Permissions** → bot scopes **only** `channels:history`, `groups:history`, `users:read` and `usergroups:read`. Install it and copy the **Bot User OAuth Token** to `SLACK_BOT_TOKEN`.
3. Invite the app to the daily channel and the watched channels (`/invite @your-app`).
4. Fill in `SLACK_DAILY_CHANNEL_ID`, `SLACK_WATCH_CHANNELS` (`label:channelId`), `SLACK_MY_USER_ID`, `SLACK_MY_GROUP_IDS` (user groups that mention you, e.g. `@leads`) and `TEAM_SLACK_MEMBERS` (`memberId:name`).

A mention counts as answered when you replied in its thread or wrote later in the channel. The daily format is the same as on Discord (bold with `*x*` works too).

### Jira and Linear

Besides GitHub Issues (and GitHub Projects for deploy dates), the queue and the deploy tracking can read Jira and Linear, read-only.

| Tracker | Access | What it adds |
| --- | --- | --- |
| **Jira Cloud** | `JIRA_BASE_URL`, `JIRA_EMAIL` and an API token (`JIRA_API_TOKEN`) from an account with read access | Your queue: `JIRA_JQL` (default: assigned to you and not done). Deploy date from a date field (`JIRA_DEPLOY_DATE_FIELD`, e.g. `customfield_10050`) |
| **Linear** | A personal API key (`LINEAR_API_KEY`) | Your queue: issues assigned to you and not finished. With `LINEAR_DUE_DATE_IS_DEPLOY=true`, the due date is the deploy date |

With the project keys (`JIRA_PROJECT_KEYS=LOAN,CRM`, `LINEAR_TEAM_KEYS=ENG`), PRs that mention a key in the title, branch or body are grouped under that issue in **PRs and deploys**, with the tracker's title, state and deploy date. You can also track an issue by typing its key (`LOAN-214`) or link.

### Data: local SQLite (MongoDB opt-in)

By default the board keeps its data in a local SQLite file (`~/.agent-board/data.db`, or `AGENT_BOARD_DB`). No server, nothing to install. MongoDB is used only with `STORAGE=mongo` plus `MONGO_URI` (or `MONGO_DATABASE_*`); a Mongo URI alone does not switch the storage. To move existing MongoDB data into SQLite, run `npm run migrate:mongo-to-sqlite` (dry run), then again with `-- --apply` after stopping the deck. It only inserts what is missing. Run `npm run doctor` (add `-- --online` to validate the GitHub and Discord tokens) to check Node, storage, tokens and the Office setup; it never prints secret values.

The board only writes to its own collections, `deck_summaries`, `deck_runs`, `deck_prs`, `deck_incidents`, `deck_decisions`, `deck_initiatives` and `deck_evals`, enforced by an allowlist in code. With MongoDB, use a database and a user just for the board.

### Feature RAGs and skills

Background reviews can use one or more feature maps (git clones with `AGENTS.md` and `packs/_index.yaml`) and the review skill from your team's skills kit. Set `FEAT_MAPS`, `FEAT_MAP_ROUTES`, `SKILLS_KIT_PATH` and `SKILL_NAMES`. **Settings** shows the status of each map and lets you test the search.


---

## Agent sessions (hooks)

```bash
npm run install-hooks     # Claude Code: ~/.claude/settings.json
npm run install-cursor    # Cursor: ~/.cursor/hooks.json
```

The installer backs up your file (`.bak-agent-board`), keeps your other hooks and never adds duplicates. Restart running sessions so they load the hooks.

On the **Agents** screen:

| Column | A card moves here when… |
| --- | --- |
| Needs you | The agent asked for permission or is waiting on a question |
| Ready for review | The agent finished its turn |
| Working | You sent a prompt or the agent is using tools |
| Idle and ended | The session has no prompt yet, or was closed |

- **Approvals:** permission requests show the exact command with **Allow** and **Deny**. The hook waits for the board only while it is open in a browser tab, for up to `AGENT_BOARD_APPROVAL_WAIT` seconds (default 120). Otherwise the terminal asks as usual. Cursor has no equivalent event, so Cursor cards have no approval buttons.
- **Changes:** the diff against the base branch, file by file, PR and CI status, and **Create draft PR** (with confirmation, never from `main`, `master`, `develop` or `production*`).
- **New task** (`N`): creates a git worktree and opens Claude Code or Cursor in it.
- **By task:** groups sessions by task ID (`FEAT-123`) found in the branch or the first prompt.
- **Phone push (optional):** set `AGENT_BOARD_NTFY` to an [ntfy](https://ntfy.sh) topic. The push carries only the folder, branch and state. Anyone who knows the topic name can read it, so pick a hard-to-guess name or a self-hosted server.


---

## Background agent runs

The ✨ button on a pending review asks Claude to review the PR in the background:

1. You see the full prompt first (review skill + relevant features from the RAGs), already masked, and can edit it.
2. Claude runs with `claude -p`, isolated from your global settings, and **read-only**: it can read the PR and the feature map, and cannot comment, approve, push or browse the web.
3. The result (verdict, risks, findings by file and line) appears in **Runs**.
4. **Create PENDING review** turns the findings into a pending review under your name. Only you can submit it on GitHub. Nothing is approved automatically.

Limits: `MAX_CONCURRENT_SESSIONS`, `SESSION_TIMEOUT_MIN` and `MAX_DAILY_RUNS`. `ANTHROPIC_API_KEY` is removed from the run environment so it never bills the API by mistake.

### Measuring AI review quality

Each finding in a review run has **Keep** and **Discard** buttons. Discarded findings never reach GitHub. Your calls feed **Metrics → AI quality**: precision (kept ÷ judged) by prompt version, severity and repository, judging coverage and cost per kept finding. The prompt version is a hash of the review skill, so changing the skill shows up as a new version and you can compare them. Precision is flagged as unreliable while fewer than half of the findings are judged.

### Tasks from issue to draft PR

The wand on a GitHub issue in **My queue** runs a task in three gated steps:

1. **Plan (read-only).** You see and can edit the masked prompt. The agent reads the code and returns a plan: steps, files, tests, risks and questions.
2. **Approval.** You answer the questions in the notes and click **Approve plan and implement**. The agent works in an isolated git worktree on `agent/<number>-<slug>`. It can only run the allowed test commands and local git (`status`, `diff`, `add`, `commit`). Push, `gh`, network and destructive commands are blocked.
3. **Independent verification.** The board itself runs `TASK_VERIFY` for the repository, so the result does not depend on what the agent reports. You see the diff by file and the full patch.

**Create draft PR** pushes the branch and opens a draft PR that closes the issue. It always asks for confirmation. **Discard** stops the agent and deletes the worktree and the local branch; the history stays in Runs.

### Send to agents (your own dispatch queue)

**Send to agents** (paper-plane icon) on a GitHub issue in **My queue** or on an **Activity** post-it hands the item to the agents with a short instruction from you. Nothing else ever runs: the dispatcher reads only the requests you sent (`deck_agent_requests`), never the queue, the board or GitHub.

1. **Triage (Haiku, no tools).** Your instruction is trusted; the item's text is treated as data. It picks the repository, kind of work, risk, priority and acceptance criteria. If something is missing it asks you (Runs → *Agent requests*) instead of guessing.
2. **Queue.** Your priority first, then the activity date, then the triage priority. It starts by itself when a slot is free (`MAX_CONCURRENT_SESSIONS`, daily limit `MAX_DAILY_RUNS`).
3. **The usual task flow** (plan → approval → implementation → verification → draft PR on click). High-risk work uses `AGENT_MODEL_TASK_HIGH`. *Approve the plan automatically* only applies to low-risk work outside `production*` and `DEPLOY_PROD_BRANCHES`.
4. An activity moves to *Doing* when the agent starts and gets the PR link in its notes. It is never marked done for you.

With `SKILLS_KIT_PATH` set (and `AGENT_KIT_MODE` not `off`), runs get the kit's `claude/CLAUDE.md` and its `claude/agents/*.md` subagents, still isolated from your global settings.

**Alerts** (plan ready, needs you, failed, ready, PR opened, activity reminders) go to a native desktop notification on the machine running the deck, even with the browser closed (`AGENT_BOARD_DESKTOP`), to your phone through ntfy (`AGENT_BOARD_NTFY`; ready and PR opened stay off the phone) and to the screen. With the tab open you get the in-app toast and one system popup per event. Outside the reminder hours only urgent alerts make noise. *Settings → Notifications* shows each channel and sends a test.

### AI pre-review in the team's CI (opt-in)

`.github/workflows/ai-review.yml` is a reusable workflow that team repositories can call. It posts one comment per PR (updated on each push) and never approves, requests changes or pushes. The agent gets the PR and the diff in the prompt and can only read the checkout. See [docs/ci-ai-review.md](docs/ci-ai-review.md). **It sends code to the model provider, so it needs company approval** and an `ANTHROPIC_API_KEY` secret.

### Measuring what the AI misses

Precision only shows what the AI flagged for nothing. **Metrics → AI quality → Fixed set** measures recall: register 5 to 10 PRs (old ones are fine) with problems you already know, giving for each one the file and the words a good review would use. **Run all** reviews each case with the current prompt version, one at a time and within the cost limits. A problem counts as found when a finding is in the same file and has one of the words, or is within 10 lines. Evaluation runs never become a GitHub review. The cases live in the board's MongoDB, not in the repository.


---

## Staff view

| Where | What it measures | Source |
| --- | --- | --- |
| **Metrics → DORA** | Deploy frequency, lead time (median and p90), change failure rate and time to restore, by week, plus the list of failed deliveries | Deploy dates of merged issues; fixes matched by `DORA_FAILURE_RE` (hotfix, rollback, revert…); incidents that name a change as the cause |
| **Metrics → Knowledge** | Bus factor per repository, share of the top author and reviewer, PRs merged without review, people who review 80%+ of a repository | Authors and reviewers of merged PRs (reviewers are recorded from this version on) |
| **Incidents** | Open incidents, late actions, % of actions done, pending postmortems (SEV1/SEV2) | Your incident log |
| **Decisions** | Open decisions past deadline, due in 7 days, or stalled for 3+ weeks without a deadline | Manual entries and ADRs imported from `docs/adr`, `docs/decisions` and similar folders |
| **Product** | Progress per stage, stages waiting on a dependency, late stages, open high risks, critical path | Issues tracked in PRs and deploys, linked by URL, `repo#123` or text in the title |

These numbers measure the process, not people. Use them in retros and planning to find bottlenecks and risks, and to show before-and-after when you change something.

### Process signals

All of these are about the process (PRs, pipelines, services), never a ranking of people, and everything stays on your machine. What needs you shows up in the **Attention** block on Today (`GET /api/attention`). The reasoning is in ADR 0034.

- **Review routed by risk.** Each open PR gets a score from its size, number of files, files that change often or showed up in past incidents, production base, critical paths, several features at once and a new author. A badge on reviews and on PRs and deploys lists the factors. High goes to you; medium and low to peer review plus the AI pre-review. Variables: `RISK_CRITICAL_PATHS` (globs separated by `;`), `RISK_HIGH_SCORE`, `RISK_MEDIUM_SCORE`, `RISK_HOT_MIN_PRS`, `RISK_NEW_AUTHOR_PRS`.
- **Authorize merge.** **Off by default** (`MERGE_AUTHORIZE=on`, `MERGE_METHOD`). Only your click merges: the deck re-reads the PR, checks it is open, approved, green and mergeable, and issues a single-use token bound to the head SHA. Never a production branch, never from an agent, never in the demo; every attempt is audited. See ADR 0032.
- **Traceability** (`G L`). Issue → PRs → deploy → incidents → lessons and decisions; or an incident back to the PRs merged shortly before it, with *Mark as cause*. The *Areas* tab shows where incident causes recur. Variables: `TRACE_SUSPECT_HOURS`, `TRACE_SERVICE_REPOS` (`service=org/repo|org/repo2` separated by `;`).
- **Weekly report and kaizen** (`G K`). Deliveries, DORA with the change since last week, risks, incidents, open decisions and up to 3 improvement proposals. *Adopt as decision* creates a decision with an owner and a date, and the next reports follow up whether the metric improved. Copy or download as Markdown. Variable: `REPORT_NOTIFY_AT` (Monday `HH:MM`; empty = no notification).
- **Flow health** (*Metrics → Flow health*). Open PRs per person above the limit (listed alphabetically) and PRs waiting longer than the p85 of their own status history. Variables: `WIP_LIMIT_PER_PERSON` (empty = off), `STALE_PR_PERCENTILE`, `STALE_PR_MIN_SAMPLES`, `STALE_PR_FALLBACK_HOURS`.
- **CI health** (*Metrics → CI health*). From GitHub Actions, read-only: p50/p85 duration and queue time, failure rate and flaky reruns per workflow. Variables: `CI_REPOS` (empty = repos seen in recent PRs), `CI_POLL_MIN`, `CI_LOOKBACK_DAYS`, `CI_FAIL_RATE_WARN`, `CI_FLAKY_WARN`.
- **SLOs** (*Metrics → SLOs*). Your SLOs in a local JSON file (copy [`docs/slo.example.json`](docs/slo.example.json)), computed from Prometheus (or a Grafana datasource), incidents or infra alerts: budget consumed, burn rate and a freeze signal. Variables: `SLO_FILE`, `SLO_POLL_MIN`, `SLO_FREEZE_AT`, `PROMETHEUS_URL`, `PROMETHEUS_TOKEN`.
- **Inbound webhooks.** **Off by default** (`WEBHOOKS_PORT`). A second listener on `127.0.0.1` that accepts signed requests (GitHub, Grafana, generic) and only triggers a refresh; nothing is written. Reach it with your own tunnel. Variables: `WEBHOOKS_GITHUB_SECRET`, `WEBHOOKS_SECRET`, `WEBHOOKS_SIG_HEADER`. See ADR 0033.

### Catalog, dependencies, costs and learning

All optional, all read-only, and `npm run doctor` shows which are on.

- **Service catalog** (`G B`). A JSON file with your services: owning team or role (never a person), repos, tier 1-4, runbook and `dependsOn`. Copy [`docs/catalog.example.json`](docs/catalog.example.json) and set `CATALOG_FILE`. Keep the real file at `office/local/catalog.json`, which git ignores. Traceability, SLOs and incidents use it (a chip with tier and runbook next to a service name), and `TRACE_SERVICE_REPOS` still works and is added to it. An invalid file shows up in Attention. ADR 0035.
- **Dependency and secret health** (*Catalog → Dependency health*). Per repository: open Dependabot alerts by severity, open secret scanning alerts, last release and open Dependabot/Renovate PRs. Counts only; secret values are never read or stored. The `GITHUB_TOKEN` needs *Dependabot alerts: read* and *Secret scanning alerts: read* (fine-grained) or `security_events`/`repo` (classic); without them, or with the feature off in the repo, the cell says *not available*. Variables: `DEPS_POLL_MIN`, `DEPS_WARN_SEVERITY`, `DEPS_RELEASE_STALE_DAYS`. ADR 0036.
- **FinOps** (*Metrics → Costs*). AI cost comes from the deck's own agent runs and office ledger (by kind, never by person; interactive Claude Code or Cursor sessions are not included). Cloud billing is **off** until `FINOPS_CLOUD_BILLING=on`:

  | Provider | Needs | Notes |
  | --- | --- | --- |
  | DigitalOcean | token with the `billing:read` scope | month to date and closed invoices; without the scope it shows *not available* |
  | Azure | the *Cost Management Reader* role (Monitoring Reader is not enough) | 6 months in one query; `AZURE_COST_API_VERSION` |
  | Heroku | nothing | manual only: `FINOPS_MANUAL_COSTS=heroku=25` |

  There is no currency conversion: lines outside `FINOPS_CURRENCY` are listed but not summed. Budgets and alerts: `FINOPS_AI_BUDGET_USD_MONTH`, `FINOPS_CLOUD_BUDGET_MONTH`, `FINOPS_ALERT_PCTS`, `FINOPS_POLL_HOURS`. ADR 0037.
- **Learning themes** (*Metrics → Learning themes* and the weekly report). Study topics grouped **by theme** (security, tests, observability, deploys…) from accepted review findings, incidents and postmortem lessons, with evidence and trend. Never by person. Variables: `LEARNING_WINDOW_DAYS`, `LEARNING_MIN_EVIDENCE`. ADR 0040.

### Approve from your phone

**Off by default** (`OFFICE_APPROVALS=on`, needs the office on). The deck posts each *Needs you* item to a **private** Discord channel (`OFFICE_APPROVALS_CHANNEL_ID`, not listed in `OFFICE_CHANNELS`) and reads the reactions by polling, so there is no new inbound port. The bot needs View Channel, Send Messages, Add Reactions and Read Message History there.

- **Only your reactions count** (`OFFICE_OWNER_CHAT_USER_ID`): ✅ resolve, 🗑 dismiss, ⏸ pause the agent. Two different reactions do nothing. Reactions from the bot or anyone else are ignored.
- Each action runs once and is audited as coming from the chat. Pending approvals expire after `OFFICE_APPROVALS_TTL_HOURS`; the answer takes up to about 30 seconds.
- A PR ready to merge is only announced, with a link (`OFFICE_APPROVALS_MERGE_READY`). **Merging is never possible from the phone**; it stays an *Authorize merge* click on the deck. ADR 0038.

### `npx tldeck` and Docker

Prepared for local use and **not published** (the package is `private`). From a clone, after `npm run build`:

```bash
npx tldeck                    # start; reads .env from the current folder
npx tldeck doctor --online    # checks the setup
npx tldeck demo               # demo data, no tokens
npx tldeck --env ./my.env --config-root ./config
```

`TLDECK_CONFIG_ROOT` is the folder with `.env`, the catalog, the SLO file and `office/local` (default: the repository root).

```bash
cp .env.example .env          # create it first, or Docker creates a folder with that name
docker compose up --build     # http://127.0.0.1:9999
```

The compose file publishes the port on **`127.0.0.1` only**, and the Host check still applies. The server only listens on `0.0.0.0` inside a container, so exposing the port on your network (changing the compose mapping) is your responsibility and not recommended. The image has no `gh` or `claude` CLI: set `GITHUB_TOKEN`; agent runs, the office and the session hooks are not available in it (hooks on the host can still post to the published port). Data lives in the `tldeck-data` volume. ADR 0039.

---

## Infra in real time

The **Infra** screen (`G S`) shows your servers and apps, the alerts that are firing and the deploys, refreshed every minute. It only **reads**: every token below can be read-only, and nothing in your infrastructure is ever changed.

| Provider | What it reads | Read-only access |
| --- | --- | --- |
| **DigitalOcean** | Droplets (status, CPU and memory from the monitoring API), App Platform apps (components with instance size and count, CPU and memory with `monitoring:read`) and their deployments | A personal access token with **read** scope (`DIGITALOCEAN_TOKEN`). `DIGITALOCEAN_TAG` limits it to droplets with a tag. A custom-scope token works too: with only `app:read` the apps are read and the provider shows *partial* (droplets need `droplet:read`, CPU/memory need `monitoring:read`) |
| **Heroku** | Apps, dynos per process type (how many are up, size) and releases. The platform API has no CPU or memory | `HEROKU_API_KEY` from an account with view access; list the apps in `HEROKU_APPS` |
| **Azure** | Resource Health (available, degraded, unavailable) and fired Azure Monitor alerts for the subscription | A service principal with the **Monitoring Reader** role: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SUBSCRIPTION_ID` |
| **Grafana** | Firing alerts from Grafana Alerting (also works for alerts fed by Prometheus, Loki or Datadog data sources) | A service account token with the **Viewer** role: `GRAFANA_URL`, `GRAFANA_TOKEN` |

**What it does with that:**

- **Alerts from thresholds:** CPU above `INFRA_CPU_CRIT` (90%) or memory above `INFRA_MEM_CRIT` (90%) for `INFRA_SUSTAIN_MIN` (5) minutes becomes a critical alert; above `INFRA_CPU_WARN` (80%), a warning. A resource that goes down is a critical alert too. Provider alerts (Azure Monitor, Grafana) come in as they are.
- **Possible cause:** a successful deploy of the same app up to 60 minutes before an alert is shown next to it.
- **Incident from an alert:** a critical alert on a production resource (name matching `INFRA_PROD_RE`, default `prod|production|prd`) opens a SEV2 incident with the alert and the suspect deploy in the timeline, at most 5 per hour (`INFRA_AUTO_INCIDENT=off` turns this off). When the alert clears, the incident is marked **mitigated**; resolving it and writing the postmortem stays with you. Any other alert opens an incident with one click.
- **Real DORA:** successful production deploys from Heroku and DigitalOcean replace issue dates in the deploy frequency, and time to restore counts until mitigation.
- **Attention block** on Today: critical alerts, warnings and resources that are down.
- **Timeline** of status changes, alerts and deploys for 24 hours, 7 or 30 days (stored in `deck_events`).

If a provider fails to answer, the last known state is kept and the error shows on its chip; alerts are never resolved because of a failed read. Generated texts follow `INFRA_LANG` (`pt-BR` or `en`).

---

## Configuration

All settings live in `.env`. [`.env.example`](.env.example) lists every variable with a comment. Empty means off.

| Group | Main variables |
| --- | --- |
| Server | `AGENT_BOARD_PORT` (default 9999), `AGENT_BOARD_DIR`, `AGENT_BOARD_APPROVAL_WAIT`, `AGENT_BOARD_TASK_RE`, `AGENT_BOARD_NTFY` |
| Data | `STORAGE`, `AGENT_BOARD_DB`, `MONGO_URI` or `MONGO_DATABASE_NAME/USER/PASS/CLUSTERNAME` |
| GitHub | `GITHUB_TOKEN`, `GITHUB_ORG`, `GITHUB_LOGIN`, `TEAM_GITHUB_LOGINS`, `GITHUB_PROJECTS`, `DEPLOY_*` |
| Discord | `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_DAILY_CHANNEL_ID`, `DISCORD_WATCH_CHANNELS`, `DISCORD_MY_USER_ID`, `TEAM_DISCORD_MEMBERS` |
| Team and queue | `TEAM_TZ_OFFSET_MIN`, `HOLIDAYS`, `QUEUE_TYPE_ORDER` |
| Agent context | `FEAT_MAPS`, `FEAT_MAP_ROUTES`, `FEAT_CONTEXT_TOKENS`, `SKILLS_KIT_PATH`, `SKILL_NAMES`, `REPOS`, `WORKTREES_DIR`, `AGENT_MODEL_*` |
| Tasks | `TASK_TEST_COMMANDS`, `TASK_VERIFY` |
| DORA | `DORA_FAILURE_RE` |
| Cost limits | `MAX_CONCURRENT_SESSIONS`, `SESSION_TIMEOUT_MIN`, `MAX_DAILY_RUNS`, `POLL_INTERVAL_MIN` |
| Privacy | `MASK_EXTRA_PATTERNS` |
| Process signals | `RISK_*`, `MERGE_AUTHORIZE`, `MERGE_METHOD`, `TRACE_*`, `REPORT_NOTIFY_AT`, `WIP_LIMIT_PER_PERSON`, `STALE_PR_*`, `CI_*`, `SLO_*`, `PROMETHEUS_*`, `WEBHOOKS_*` |

Real environment variables take priority over `.env`. Restart the server after changing it.


---

## Privacy and security

- The server listens on **127.0.0.1 only**. This is not configurable.
- It checks the `Host` header (against DNS rebinding). Every write needs an `X-Agent-Board` header and a local `Origin`, so no website open in your browser can approve tool calls, start agents or open PRs.
- **Personal data is masked** (CPF, CNPJ, emails, phones, cards, bank details, income, tokens) before any text goes to a model, to the database or to an error message. Extra patterns go in `MASK_EXTRA_PATTERNS`.
- Discord sync uses a **read-only bot**. Only the optional Office (off by default, ADR 0030) sends messages, and only in the channels you configure, never mentioning anyone.
- MongoDB writes are limited to the board's own collections. No index is created on other collections.
- Nothing is posted to GitHub without your click: draft PRs and pending reviews always ask for confirmation.
- Secrets live only in `.env`, which is git-ignored. They are never shown on screen or logged.
- Before using it at work, check that your company allows the AI tools and the integrations you turn on.


---

## Language

The interface is available in **English** and **Portuguese (Brazil)**. The first visit follows your browser language. Switch any time with the **EN/PT** button in the header, the `L` shortcut or **Settings → Language**.

Texts written by people and tools (issue titles, daily messages) stay in their original language. Texts the deck writes by itself — agent answers (reviews, plans), the PENDING review and draft PR bodies on GitHub, alert titles and incident timelines — follow `CONTENT_LANG` (`en` by default, or `pt-BR`).


---

## Development

```bash
npm run dev          # API (tsx watch) + web (Vite, http://127.0.0.1:5173)
npm test             # hooks (node --test) + server + web (Vitest)
npm run typecheck
npm run test:e2e     # interface end to end (Playwright) on the demo
npm run build && npm start
```

```
tldeck/
├── apps/
│   ├── server/        # Fastify + Zod: routes, GitHub/Discord sync, MongoDB, agent runs, masking
│   └── web/           # React + Vite + Tailwind + shadcn/ui
├── hook.js            # Agent hook (plain JavaScript, no dependencies, starts in milliseconds)
├── install.js         # Installs/removes hooks for Claude Code or Cursor
├── demo.js            # Sample agent sessions
├── lib/               # Hook libraries: session state, transcript usage, pricing
├── docs/adr/          # Architecture decision records
├── ci/                # AI pre-review script for the reusable workflow
├── .github/workflows/ # CI and the reusable AI review
└── .env.example
```

**Adding UI text:** write the English text inside `t('…')` (or `k('…')` in constants) and add the Portuguese version to `apps/web/src/lib/i18n-pt.ts`. When two texts read the same in English but not in Portuguese, add a context suffix: `t('Open|decisions')` shows "Open". A test fails if any text has no translation or if the `{variables}` differ.

The previous single-file server is still available as `npm run start:legacy` until it is removed.


---

## Troubleshooting

| Problem | What to do |
| --- | --- |
| No card for a real session | Restart the session. Check `/hooks` inside Claude Code, and that `~/.agent-board/sessions` gets one JSON per session. If you moved the folder, run `npm run install-hooks` again |
| A block says "not configured" | Fill in the variables it names in `.env` and restart. **Settings** shows what is missing |
| `EADDRINUSE` on start | Port 9999 is in use. Set `AGENT_BOARD_PORT` |
| A card is stuck in the wrong column | A crashed session may never send its last event. **Dismiss** it; the next event recreates it |
| Project dates don't show | The token lacks `read:project`. Run `gh auth refresh -s read:project` and set `GITHUB_PROJECTS` |
| Installer says "invalid JSON" | Fix your `settings.json`/`hooks.json` or restore the `.bak-agent-board` backup, then install again |


---

## Uninstalling

```bash
npm run uninstall-hooks     # Claude Code
npm run uninstall-cursor    # Cursor
```

Only the board's hooks are removed. Then delete the project folder and, if you want, `~/.agent-board`.

---

## Contributing and roadmap

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the checks a PR must pass and how decisions are recorded. The plan for the next versions is in [ROADMAP.md](ROADMAP.md), and the changes per version in [CHANGELOG.md](CHANGELOG.md). To report a vulnerability, follow [SECURITY.md](SECURITY.md).

**Name change:** this project was called *Agent Board* until v0.3. Environment variables (`AGENT_BOARD_*`), the data folder (`~/.agent-board`) and the request header keep the old name so existing installs keep working.

---

## License

MIT
