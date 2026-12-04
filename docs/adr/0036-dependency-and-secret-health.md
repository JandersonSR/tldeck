# ADR 0036 — Dependency and secret health: read-only counts

- **Status:** accepted
- **Date:** 2026-12-04

## Context
A tech lead wants one place to see which repositories have open vulnerability alerts, leaked-secret alerts
or no recent release. GitHub exposes this through the Dependabot and secret scanning APIs. The second one
can return the secret itself, which the deck must never hold.

## Decision
- **Read-only, counts only.** The deck calls `GET` endpoints only: Dependabot alerts (open, first page of
  100, marked *truncated* when full), secret scanning alerts (open, `hide_secret=true`) and a GraphQL query
  for the last release, `pushedAt` and open Dependabot/Renovate PRs.
- **Secret values are never read, stored or logged.** The response schema keeps only the alert number and
  its creation date and drops every other field, so the doc stored in `deck_deps_health` has no secret
  key. `hide_secret` asks GitHub not to send the value at all; this parameter was not confirmed against
  the documentation (UNCERTAIN), and the schema is the guarantee that holds either way.
- **Missing permission is a state, not an error.** 403 and 404 map to *not available* with a reason
  (`no_permission_or_disabled`, `disabled_or_not_found`); other failures are *error* with a masked message.
  Secret scanning on private repos needs GitHub Secret Protection, and without it the cell says so.
- **"Outdated" means three things only:** age of the last release, open update PRs, and age of the oldest.
  Lockfiles and manifests are not analysed.
- **Scope.** Repos come from the catalog, otherwise from the repos seen by CI health, at most 20. Polling
  is sequential, every `DEPS_POLL_MIN` minutes, with a single run at a time. Token needs *Dependabot alerts:
  read* and *Secret scanning alerts: read* (fine-grained) or `security_events`/`repo` (classic).
- **Alerts.** A `deps_health` alert for critical findings (once per repo per day) and a `secret_alert` only
  when the count of open secret alerts goes up.

## Alternatives
- Reading alert details (package versions, secret locations): more useful, but it widens what the deck
  must protect.
- Scanning lockfiles for outdated packages: duplicates what Dependabot and Renovate already do.

## Consequences
- The numbers are a pointer to GitHub's own pages, not a replacement for them.
- More than 100 open alerts in a repo show as 100+.
