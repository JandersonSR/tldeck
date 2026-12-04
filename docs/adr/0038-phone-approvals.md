# ADR 0038 — Phone approvals: owner reactions, safe actions only

- **Status:** accepted
- **Date:** 2026-12-04
- **Extends:** ADR 0030 (office chat write path)

## Context
*Needs you* items wait for the owner on the deck screen. The owner would like to clear the simple ones from
a phone. The deck only listens on `127.0.0.1` (ADR 0033 forbids exposing writes), so any design that needs
an inbound public endpoint is out.

## Decision
- **Discord reactions read by polling.** The deck posts each open *Needs you* item to a configured private
  channel and reacts with ✅ 🗑 ⏸. Every `max(30, OFFICE_POLL_SEC)` seconds it reads the reactions through
  the REST API, using the same restricted write client as the office. Latency is up to about 30 seconds.
- **Not buttons.** A Discord button click reaches a bot only through a Gateway connection or a public
  Interactions endpoint. Without one, Discord shows "This interaction failed". The deck would need a new
  entry surface.
- **Not ntfy actions.** An `http` action is fired by the phone, so the deck would have to be reachable from
  the internet with a write endpoint, and the action's secret would sit on the ntfy server, readable by any
  subscriber of a public topic.
- **Only the owner counts.** A reaction triggers an action only if the owner's chat user id is among its
  users. The bot's own reaction and anyone else's are ignored. Two different action reactions are
  *ambiguous* and do nothing.
- **Safe actions only:** resolve (✅), dismiss (🗑) and pause the agent (⏸), the same calls as the deck
  screen, audited as `owner` with "(via chat)".
- **Merge is never possible from the phone.** A PR ready to merge is announced with a link and no
  reactions. The approvals service receives only `Pick<MergeService, 'candidates'>`, so it has no code path
  to merge, and no route of this feature writes.
- **Idempotent.** The approval doc moves from `pending` to `acted` before the effect runs, so a second tick
  cannot repeat it. An item already resolved on the screen becomes `stale`. Pending items expire after
  `OFFICE_APPROVALS_TTL_HOURS` and the message is edited to say so.
- **Channel rules.** The channel must be private and must not be in `OFFICE_CHANNELS` (the router would
  read the deck's own messages). The doctor checks this. Needs the office on and the bot permissions View
  Channel, Send Messages, Add Reactions and Read Message History.
- **Off by default** (`OFFICE_APPROVALS=on`).

## Alternatives
- Gateway WebSocket for button clicks: a long-lived connection and a new dependency for a small gain.
- A public tunnel to the deck: contradicts ADR 0033.

## Consequences
- If the owner's Discord account is compromised, someone could dismiss items or pause agents. The impact is
  low, reversible on the screen and audited. It cannot merge anything.
- Two deck instances on the same database are not supported, as before.
