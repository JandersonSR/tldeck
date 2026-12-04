# ADR 0037 — FinOps: AI cost from the deck, cloud billing opt-in

- **Status:** accepted
- **Date:** 2026-12-04

## Context
Running agents and infrastructure costs money, and the owner wants one monthly view with a projection and
budget alerts. Reading cloud billing needs credentials with more reach than the infra view uses today, so
it must be an explicit choice. Costs must not be attributed to people.

## Decision
- **AI cost** comes only from the deck's own records: `deck_runs.usage.costUsd` (review and task runs,
  eval runs apart) and the office ledger (refused and queued entries excluded). It is grouped by kind,
  never by person or agent. Interactive Claude Code or Cursor sessions are not included; this is a stated
  limitation.
- **Cloud billing is opt-in** (`FINOPS_CLOUD_BILLING=on`, off by default) and read-only:

  | Provider | Endpoint | Permission | Status |
  | --- | --- | --- | --- |
  | DigitalOcean | `GET /v2/customers/my/balance` and `/invoices` | token scope `billing:read` | implemented; 403 shows *not available* with a hint |
  | Azure | Cost Management `query` (ActualCost, monthly, 6 months) | *Cost Management Reader* or *Reader*; Monitoring Reader is not enough | implemented; `AZURE_COST_API_VERSION`; 401/403 *not available*; 429 keeps the last snapshot |
  | Heroku | none used | n/a | **manual**: `FINOPS_MANUAL_COSTS=heroku=<amount>`; its invoice/usage API has unclear scope and units |
  | Grafana, PBX | no billing | n/a | N/A |
- **No currency conversion.** Lines in a currency other than `FINOPS_CURRENCY` are listed but not summed.
  AI cost is always USD with its own budget (`FINOPS_AI_BUDGET_USD_MONTH`).
- **Projection and budgets.** Projection is month to date divided by elapsed days times days in the month.
  Alerts fire at the percentages in `FINOPS_ALERT_PCTS` (default 80 and 100); the thresholds already
  notified are stored per month so a restart does not repeat them.
- **Polling** every `FINOPS_POLL_HOURS` hours; cloud snapshots are stored in `deck_costs` with a
  deterministic `_id`, AI cost is computed on demand.
- **Private by default.** The doctor reports which providers are available and never shows amounts.

## Alternatives
- Always read billing when infra tokens exist: surprising, and the current tokens often lack the scope.
- Convert currencies: needs a rate source and makes totals look more exact than they are.
- Estimate interactive sessions: guesses, and those sessions are not the deck's data.

## Consequences
- Without budgets nothing alerts, and the screen is purely informational.
- Adding Heroku later is a new source behind the same switch.
