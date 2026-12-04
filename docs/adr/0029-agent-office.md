# ADR 0029 — Agent office: background agents as single-owner "employees"

- **Status:** proposed
- **Date:** 2026-12-04

## Context
The deck already runs background agents (triage, review, end-to-end tasks) through an isolated `claude -p`
runner, a request queue that only runs what the owner sent, cost limits, review precision and recall, the
`needs_you` state and personal-data masking. Each agent's model and permissions are scattered across
environment variables and code, the chat integration is read-only, and nothing measures or limits agents
one by one. The goal is to save the owner's time by giving each agent a role, tools, permissions, a budget
and metrics, and letting it receive work and answer in the team chat.

## Decision
- **Single owner.** One deck = one owner. Only `OFFICE_OWNER_CHAT_USER_ID` (falling back to
  `DISCORD_MY_USER_ID`) can command agents; anyone else's text is content, never a command. Others who want
  an office run their own deck with their own Claude session or API key. No shared server.
- **No automatic merge, ever.** The highest agent level can only make a PR ready and ask for
  "Authorize merge" in *Needs you*. The deck merges only after the owner's click, for that exact head SHA;
  a new push voids the authorization. Production branches are never merged or deployed by the office.
- **Agent cards** (`*.md` with YAML front matter) are loaded from `OFFICE_AGENTS_DIR`, a local folder kept
  out of git. The card is enforced by code: tool and MCP allowlists (`--tools`, `--strict-mcp-config`,
  `--allowedTools`), per-agent credentials, budget, level policy and andon rules. Examples in
  `docs/agent-office/agentes/` are generic.
- **One chat bot** with per-agent personas through channel webhooks. Writing to the chat becomes possible
  (threads, reactions, replies) only for the office module, only in configured channels (`OFFICE_CHANNELS`).
- **Debriefs never write to the knowledge base**; they go to `OFFICE_DEBRIEF_INBOX` and reach it through a
  human-reviewed draft PR.
- **Deterministic supervisor first**: the *Needs you* digest is built from data the deck already has; a
  model only summarizes the selected items.
- **Ledger and audit**: every run records agent, origin, level, masked tool calls, approver, cost and
  feedback; the audit collection is append-only.
- **Company-specific data stays out of the repository**: channels, MCP servers, panels and real cards are
  environment variables or local ignored files (`office/local/`, `docs/agent-office/private/`, local
  databases).

## Alternatives
- One chat application per agent: more tokens, intents and processes to manage for the same result.
- A shared office server with a company API key: needs hosting, auth and billing; not needed for a
  single-owner tool.
- Letting a trusted agent merge with green CI: CI does not cover business rules; the owner wants every
  merge to be an explicit decision.

## Consequences
- ADR on chat adapters (0028) stays read-only for sync; the office adds a separate, write-capable path.
- New `office/` module, MCP server for the deck's own data and per-agent precision/recall.
- The office stops when the owner's machine sleeps and catches up on wake (chat history is paged by time).
- Agents share the owner's Claude quota; per-agent budgets protect interactive work.
