# ADR 0041 — The office as coordinator: cards by executor, delegation to the deck's agents

- **Status:** accepted
- **Date:** 2026-12-10
- **Extends:** ADR 0029 (agent office), ADR 0030 (office chat write path), ADR 0038 (phone approvals)

## Context
The office answers the owner in Discord threads, but the deck already has agents that do more: plan and
implement a task, review a PR, write files. The owner wants to ask for that from the chat (and from a phone)
without opening the deck, and to get a daily and some documents on request. The office must not become a
second, parallel way to run agents, with its own tools, budgets and write paths.

## Decision
- **One card per capability, deterministic routing, no coordinator model.** A card has an `executor`:
  `resposta` (the MVP answer), `tarefa`, `review`, `daily`, `digest_daily`, `docs` or `runbook`. Routing is
  the same as before (`agent:<id>` token, channel role, mention) plus two cheap hints: a `repo:<name>` token
  and `gatilhos.prefixos` (the first word of the message, for example `daily`). With several candidates a
  prefix picks one, then the only card without prefixes (the channel default); otherwise the message is
  ambiguous and nothing runs. A triage model on every message would cost money and would not be deterministic
  (P5). The role mention of the bot counts as a bot mention.
- **The office delegates, it does not execute.** `tarefa`, `docs` and `runbook` create a `deck_agent_requests`
  document with `source.kind = 'chat'` (`sourceKey = chat:<messageId>`, `origin.ledgerId`). From there the
  existing flow runs: dispatcher, task service, plan, approval, worktree or copy, verification. `review` calls
  the review service. The card cannot declare tools (the executor defines them), and the level is `estagiario`
  or, for `tarefa`, `docs` and `runbook`, `junior` (reaches a draft PR, never more).
- **`daily` and `digest_daily` run inside the office pipeline, without tools.** The code gathers the evidence
  (commits of `DAILY_GIT_AUTHOR` in the local repos, recent PRs, or the dailies of the day in the daily
  channel); the model only formats it, inside `md` fences, with the kit skill (`SKILL_NAMES=daily=…`) or a
  fallback format. They run only when the owner asks (prefixes `daily`, `digest`), never on a schedule.
- **`docs` and `runbook` write into a private folder.** `OFFICE_OUTPUT_DIR` (default
  `~/.agent-board/office/output`; the doctor reports an error if it is inside a git repository) holds
  `docs/<slug>` and `runbooks/<slug>`; the `pasta:<slug>` token chooses the slug. The request is created
  already triaged (no model, no repo choice), the plan is auto-approved because the risk is low, the run uses
  files-only tools (`Read`, `Edit`, `Write`, `Grep`, `Glob`; no `Bash`, no network) and a context repo
  (`repo:`) is only read. When the run is ready the files are copied into the folder, with a backup of every
  file that is overwritten. A runbook only documents steps; nothing is ever executed. The target folder must
  be inside `OFFICE_OUTPUT_DIR` (checked again by the task service).
- **Reporting by polling.** Each office tick reads the ledger entries with status `delegated`, crosses them
  with the request and the run, and posts every new state once in the thread (plan ready, needs you, ready, PR
  opened, applied, failed, discarded, review done). Planning, implementing and verifying stay silent (P7).
  Polling survives a restart and covers reviews, which emit no phase events. After a restart the threads of
  open work are allowed for writing again. A delegation is watched for 7 days.
- **Owner reactions on the bot's own message (extends ADR 0038):** ✅ approves the plan, 🗑️ discards it, and
  🚀 opens the **draft** PR. The same rules as ADR 0038 apply: only the owner's reaction counts, read by
  polling, recorded before the effect so a second tick cannot repeat it, and the run phase is checked again
  right before acting (approved in the deck meanwhile means nothing happens). Two different reactions do
  nothing. The message that offers an action is posted by the bot itself, never through a persona webhook. A
  concurrency limit (429) is retried on the next tick. 🚀 is never offered, and refused, for a repository on
  `NO_LLM_TRACE_REPOS` (ADR 0042), for a workspace that is not a git repository, or for a production base.
  Merging is still impossible from the chat. `OFFICE_RUN_REACTIONS=off` turns all of this off.
- **Replies in the thread.** A message in a thread is still not a command. The one exception is the thread of
  delegated work (executor `tarefa`) and only when `OFFICE_RUN_REACTIONS` is on: the owner's text there answers
  the triage question (`repo:<name>` sets the repository) or becomes a note sent with the plan approval. It
  goes through the mask and the injection detector first.
- **Nothing is attached to Discord.** Patches and generated files are never uploaded. The thread gets paths
  (the working copy, the patch, the output folder) and counts.

## Alternatives
- A coordinator card with a model that triages every message: cost on each message, not deterministic.
- A listener on the task events: it does not cover reviews or a restart. Polling does.
- Attaching the patch or the files to the thread: it would move code into the chat, even masked. Rejected.
- Letting the office run its own agent loop with tools for these jobs: a second write path to guard. The
  deck's flow already has budgets, pause, ledger and approval.

## Consequences
- The cost of delegated work appears in `deck_runs`; in the office ledger it is zero. The per-card budget
  counts executions, not dollars; `MAX_DAILY_RUNS` and `MAX_CONCURRENT_SESSIONS` still apply.
- Reading a thread and posting to an archived thread depend on Discord behaviour that was not verified
  against a live server. A failed post is not marked as posted and is tried again on the next tick.
- If the owner's Discord account is compromised, someone could approve a plan or open a draft PR. Both are
  reversible in the deck, audited as `owner` (`chat_*`), and neither merges.
- No merge, ever; deploy stays manual.
