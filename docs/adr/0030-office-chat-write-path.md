# ADR 0030 — Office chat write path

- **Status:** accepted
- **Date:** 2026-12-04

## Context
ADR 0028 made the chat adapters read-only, and the Discord bot never sent anything. The agent office
(ADR 0029) needs to acknowledge a request, answer in a thread and report a stop, so the deck must be able
to write to the chat. That write path has to stay small, owner-only and impossible to point at channels
the owner did not choose.

## Decision
- **Sync stays read-only.** `sources/discord.ts` and `sources/chat.ts` do not change. Writing lives in a
  separate client, `office/discord-office.ts`, used only by the office service. The office is optional and
  off by default (`OFFICE_ENABLED`); with it off the bot sends nothing.
- **Only configured channels.** The client refuses (`OfficeWriteDenied`) any write outside the channels in
  `OFFICE_CHANNELS` and the threads it created itself. Every write sets `allowed_mentions: { parse: [] }`,
  so an answer never pings anyone. Persona webhooks must match the Discord webhook URL shape, and webhook
  URLs and tokens never appear in errors or logs.
- **Only the owner commands.** The author must be `OFFICE_OWNER_CHAT_USER_ID` (or `DISCORD_MY_USER_ID`).
  Everyone else's text is data. Messages inside threads are not commands in the MVP; only channel messages
  are polled. Nothing runs from messages older than 24 h, and the first cycle starts after
  `OFFICE_POLL_SEC` with the cursor at the moment the deck started.
- **Deterministic routing, no model.** Order: bot, owner, channel known, mention of the bot or the token
  `agent:<id>` (the token replaces the mention), channel role, then cards. A card with `mencao: false`
  answers without a mention. More than one candidate is ambiguous and ends in a stop reaction.
- **Untrusted content.** A replied-to or quoted message goes into the prompt inside a random-boundary
  `untrusted` envelope. A deterministic detector runs on the owner's text and on quoted text; a hit
  refuses the run without starting it, reacts with a stop sign and opens a *Needs you* item.
- **Output filter.** Answers have images removed, links outside the card's allowlist replaced and personal
  data masked, and are split to fit the chat limit.
- **Isolation of the agent process.** The card is enforced by code: tool allowlist, MCP servers filtered
  to those named in the card, and an environment allowlist, so the runner only passes the credentials the
  card lists (plus the basic system variables). `${VAR}` in a card only expands `OFFICE_*` variables. The
  MVP accepts only the lowest level and only the read-only built-in tools `Read`, `Grep` and `Glob`.
- **Budget.** Per agent, the lower of the card and the instance limit; defaults 20 runs/day and US$ 20/month.
  Only runs that actually ran count; a refused or queued request does not.
- **Andon.** The cord stops the agent: a stop reaction, a *Needs you* item and an `office_andon` alert.
  The owner's thumbs up or down on an answer is recorded as feedback.
- **No merge, ever.** The office has no merge or deploy path.
- **Bot permissions** (private bot): View Channels, Read Message History, Message Content intent, Send
  Messages, Send Messages in Threads, Create Public Threads, Add Reactions, plus the channel webhooks if
  personas are used.

## Alternatives
- Reuse the sync client for writes: one mistake in a refactor would give the whole sync write access.
- Let any team member command agents: turns every chat message into a prompt-injection channel.
- A model-based router: costs tokens on every message and adds a place to attack.

## Consequences
- The read-only guarantee of the sync remains true and testable; the write surface is one small file.
- The README statement about the bot changes from "only reads" to "sync only reads; the office, when on,
  writes only to the configured channels".
- The office needs the bot to be in the channels with the permissions above; `npm run doctor` checks the
  configuration.
