# ADR 0033 — Durable office queue and conversations: leases, recovery, retries, pause, gateway and follow-ups

- **Status:** accepted
- **Date:** 2026-12-05

## Context
The office (ADR 0029, 0030) read the chat by polling and ran one entry at a time. A restart in the middle of a run
lost the work, a failed run was not retried, a usage limit could not pause the queue, and a reply in an office
thread started a new conversation with no memory of the last one. The owner also had no single switch to stop
every agent. Running on an always-on machine (ADR 0032) makes these failures routine rather than rare.

## Decision
- **Ledger entry fields.** Each entry (`deck_office_ledger`) carries `attempts`, `notBefore`, `leaseUntil`,
  `priority` (0 owner request, 1 follow-up, 2 deck event, 3 schedule; lower runs first), `quoted` (masked, replaces
  the old in-memory quote map), `parentId`, `sessionId`, `resumeSessionId` and `trigger` (`chat`, `followup`,
  `schedule` or `event`, with a `ref`). `origin.provider` is `discord`, `schedule`, `event` or `webhook`.
- **Claim and lease.** A queued entry is claimed with one atomic update (`status: queued` to `running`). Two decks
  on the same database cannot both get the same entry. The claim sets `leaseUntil` to now plus 2 minutes, and a
  timer renews it every 30 seconds while the child runs. **The lease is advisory today:** nothing expires a lease.
  Recovery at startup does not check it (see below).
- **Recovery on start.** Every entry found `running` goes back to `queued` with `attempts + 1`. If that exceeds
  `OFFICE_MAX_ATTEMPTS` (1 to 10, default 3), the entry becomes `failed` with "interrupted too many times". The
  audit log records how many were requeued and failed.
- **Retries with backoff.** A run is transient when the CLI could not start, or the error looks like a network
  failure (`ECONNRESET`, `ETIMEDOUT`, `fetch failed`, 502, 503, 504, and similar). A timeout counts as transient
  only on the first attempt. A transient run goes back to the queue after 1, 5 and then 15 minutes, and each retry
  counts as an attempt. Other failures go to `failed` at once.
- **Usage-limit pause.** A result or error that matches `usage limit`, `rate limit`, `429` or `overloaded` is a
  limit. If the message has a reset time after a `|` (a Unix time in seconds or milliseconds), the queue waits
  until then. Without one it waits 30 minutes. The state key `office:resumeAt` holds the time. The entry returns to
  the queue **without using an attempt**, and the owner gets one *Needs you* item (`limit`) per window.
- **Pause all (kill switch).** The state key `office:pausedAll` stops every new run while ingestion and queueing
  continue. Control is through `POST /api/office/pause-all` with `{ "paused": boolean }`, the *Pause all* and
  *Resume all* buttons on the queue strip (with a confirmation dialog), and the owner's commands
  `!office pause`, `!office resume` and `!office status` in an office channel. Per-agent pause is separate.
- **Global daily cap.** `OFFICE_MAX_RUNS_DAY` (optional, 1 to 10000) counts runs across all agents since the start of
  the local day. It counts entries whose status is not `refused` or `queued`, and it is checked on top of each
  agent's own budget. A refused entry gets a *Needs you* item.
- **Cross-instance duplicate check.** Before a chat message is queued, the office asks the chat for the message and
  skips it when the bot already reacted 👀 (another deck on the same bot got there first). A lookup error counts as
  "not claimed".
- **Gateway, with polling as catch-up.** `OFFICE_GATEWAY=1` opts in to a Discord Gateway WebSocket client
  (`office/gateway.ts`). It identifies with the GUILDS, GUILD_MESSAGES, GUILD_MESSAGE_REACTIONS, DIRECT_MESSAGES and
  MESSAGE_CONTENT intents, sends heartbeats with jitter, checks acknowledgements (a missing one means a zombie
  connection, so it reconnects and resumes), reconnects with exponential backoff (1 s base, 60 s cap, jitter), and
  stops for good on fatal close codes (bad token or intents). While the gateway is ready, chat polling runs only
  every `max(OFFICE_POLL_SEC, 300)` seconds. Without a ready gateway, polling runs on every tick.
- **Thread follow-ups with session resume.** With the gateway on, an owner message in a thread the office created
  (the last 7 days) becomes an entry with `priority 1`, `trigger.kind followup`, `parentId` set to the parent entry and
  `resumeSessionId` copied from the parent's `sessionId`. Office runs are persisted (`persistSession`) when follow-ups
  are on, and the runner passes `--resume`. The answer goes into the same thread. Polling also reads the threads of
  entries answered or escalated in the last 72 hours (at most 20 threads). At startup, threads of the last 7 days
  become writable again. If the parent has no session, the follow-up fails with a clear message.
- **DM approvals.** With `OFFICE_DM_APPROVALS=1` and the gateway on, each *Needs you* item is also sent to a direct
  message with the owner, with **Done** and **Dismiss** buttons (`custom_id` `needs:<id>:done` or `needs:<id>:dismissed`).
  The DM is the only direct channel the office may write to. A button press (interaction type 3) from anyone other
  than the owner gets an ephemeral "You are not allowed to do this." reply. The owner's press resolves the item and
  updates the message, and the buttons are removed.

## Alternatives
- **Keep polling only.** Simple, but a 20-second delay per message and no way to get a reply in a thread without
  polling every thread. The gateway keeps polling as the fallback.
- **An external queue (Redis, RabbitMQ).** Rejected: the store that already exists (SQLite or Mongo) gives atomic
  claims and the ledger in one place, and the deck is single-owner.
- **Resume by replaying the thread into a new session.** Rejected: `--resume` keeps the CLI's own context and tools
  exactly as they were, and the replay would cost more tokens and could drift from the first answer.
- **Retry everything with the same backoff.** Rejected: a usage limit does not get better in 15 minutes, and a
  limit retry should not spend an attempt.
- **A library for the gateway.** Rejected: the client needs only a few opcodes and uses Node's global WebSocket.
  A small client is easier to test with a fake socket and a manual clock.

## Consequences
- **At-least-once runs.** A run interrupted after it posted its answer but before the ledger was updated runs again
  on restart and can post a second answer. The claim prevents two decks from running the same entry at the same time,
  not a repeat after a crash.
- **Recovery ignores leases.** Because startup requeues every `running` entry, two decks must not serve the same
  database at once. A deck that holds its own database (the default) is not affected.
- Follow-ups need the gateway, and `--resume` needs the session file that the CLI keeps locally. A session that is
  missing after a move to another machine makes its follow-up fail with a clear message.
- The usage-limit pause is global. One agent that hits a limit stops every agent until the reset time.
- Button presses arrive only through the gateway, so DM approvals need it. The doctor warns when DM approvals are on
  without the gateway.
- More states (`queued` with `notBefore`, `refused`, `andon`) mean more to explain in the UI. The queue strip shows
  counts, the running list, the pause state and the limit badge.
