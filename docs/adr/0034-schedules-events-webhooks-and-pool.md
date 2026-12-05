# ADR 0034 — Schedules, deck events, signed webhooks and the worker pool

- **Status:** accepted
- **Date:** 2026-12-05

## Context
Until now every office run started from a message in the chat. The owner wanted agents to start by themselves:
a summary every weekday morning, an update when a PR merges or a deploy finishes, a reaction to an alert or to an
external webhook. Runs also had to overlap safely: two agents may work at the same time, but one agent must never
run twice at once and two agents that share an area (for example, the same repository) must not touch it together.
The queue from ADR 0033 is the place for all of this, so the new starts reuse its ledger, budgets, guards and pause
switches.

## Decision
- **Cron in the agent card.** A card may declare `gatilhos.agenda`, a list of `{ cron, pedido }`, where `pedido` is
  the request the agent receives. The cron has five fields (minute, hour, day of month, month, day of week) and
  supports `*`, lists, ranges and steps. Names such as `MON` are not supported. Day of week uses 0 to 7, where 0 and 7
  are Sunday. When both day of month and day of week are restricted, a day matches if either one does, as in classic
  cron. Times are evaluated in the team time zone (`TEAM_TZ_OFFSET_MIN`, a fixed offset, so daylight saving time is not
  followed). `office/cron.ts` is pure and has no clock.
- **Schedule state and catch-up.** The first time a schedule is seen, the deck only records the current time, so
  nothing runs retroactively. After downtime, at most one run per schedule is queued, for the latest missed slot.
  Earlier missed slots are skipped and written to the audit log. If the previous run of the same schedule is still
  queued, the new one is coalesced. The scan of missed slots stops after 5000 slots. The state is kept per card and
  schedule, and it resets when the cron expression changes.
- **Deck events.** `gatilhos.eventos` lists `{ evento, pedido }`. The known kinds are `pr_merged`, `deploy_done`,
  `incident_opened` and `infra_alert`, plus `webhook:<source>` and `webhook:<source>:<event>`. The deck emits them
  where it already detects the change: `pr_merged` in the sync service, `deploy_done`, `infra_alert` and
  `incident_opened` in the infra service, and `incident_opened` when a manual incident is created. A subscription to
  `webhook:github` also matches `webhook:github:pull_request`. Other kinds match exactly. Emitting never waits and never
  throws. Events older than a day are ignored. Each `kind` plus `id` runs once (the hash is kept in the office state).
- **Event payload.** The payload is rendered as flat `key: value` lines (scalars and scalar lists, up to 3 levels of
  nesting, at most 40 lines and 3000 characters). It is masked before it is queued, and it goes into the prompt inside
  the same untrusted envelope as chat text.
- **Signed webhook listener.** `OFFICE_WEBHOOK_PORT` (1024 to 65535) starts a second HTTP server bound to `127.0.0.1`
  only. It runs only when the office is enabled and not in demo mode. `POST /hooks/<source>` with a body of at most
  256 KB (413 above that) and a header `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the raw body>` (compared in
  constant time; 401 when it does not match) becomes the event `webhook:<source>`, or `webhook:<source>:<X-GitHub-Event>`
  when that header is present. The body must be a JSON object (400 otherwise). A valid request gets 202. Without
  `OFFICE_WEBHOOK_SECRET` every request gets 503. Other paths get 404 and other methods 405. The `X-GitHub-Delivery`
  header (or `X-Delivery-Id`) is the event id, so a retry of the same delivery is not run twice. The secret and the
  payload are never logged. Exposing the port is the owner's job, through a tunnel of their choice.
- **Worker pool.** `OFFICE_CONCURRENCY` (1 to 20, default 1) is the number of runs in flight. The pool picks queued
  entries by priority and then by age, and it skips entries that are not due yet (`notBefore`). It does not start
  anything while `office:pausedAll` is set or a usage-limit window is open. An entry may start only when:
  - its agent has no run in flight (one run per agent at a time), and
  - no running agent shares one of its `areas` (the card key `areas`, a list of names, lowercased).
  A blocked entry does not hold back the entries behind it. Budgets (per agent and the global daily cap) are checked
  in the same pass, before a worker is claimed.

## Alternatives
- **An operating-system cron job that calls the deck.** Rejected: it would bypass the ledger, the budgets and the pause
  switch, and it could not catch up on missed slots in one place.
- **A scheduling library (node-cron, Agenda).** Rejected: the expressions are small, and the catch-up rule and the
  coalescing need the deck's own state. A parser of about 80 lines is easy to test without a clock.
- **A message broker for events.** Rejected for a single-owner tool. An in-process bus that never waits is enough, and
  the ledger keeps what matters.
- **A public webhook endpoint on the deck.** Rejected: the deck never binds a public address (ADR 0032 keeps the
  loopback-only binding). The listener is local, and the owner decides how to expose it.
- **One process per agent.** Rejected: each process would need its own checks against the shared budgets and pause
  state, and the per-agent and per-area rules would be spread across processes instead of living in one pool.
- **Locks by repository instead of by area.** Rejected: an area is a name the card owner chooses, so one agent can
  cover several repositories or none.

## Consequences
- A card can now start work without a chat message. The owner has to read the card's `gatilhos` section to know what
  will run. The doctor reports how many schedules and event triggers exist, and it warns when a webhook is subscribed
  but the port or the secret is missing.
- An answer of a scheduled or event run is posted as a new message in the first channel of the card's
  `gatilhos.canais` that is configured in `OFFICE_CHANNELS`. The answer goes into a thread under that message, and
  the owner can continue it there (ADR 0033).
- The cron has no names, no seconds and no daylight-saving rules. Slots that fall inside a time-zone change follow the
  fixed offset.
- Events run at most once per `kind` plus `id`. An event emitted again with the same kind and id does not start a
  second run.
- With the default concurrency of 1 the behavior matches the old one-run-at-a-time loop. Raising it adds more cost
  against the owner's quota, so the budgets and the global daily cap should be set before the value goes up.
