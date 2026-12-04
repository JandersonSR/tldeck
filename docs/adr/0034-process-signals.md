# ADR 0034 — Process signals: measure the process, never rank people

- **Status:** accepted
- **Date:** 2026-12-04

## Context
The deck already measures flow, DORA and knowledge spread. Round 2 adds more signals: PR risk, traceability
from issue to incident, a weekly report with improvement proposals, WIP and stale PRs, CI health and SLOs.
Signals like these are easy to turn into a scoreboard of people, and easy to turn into noise that nobody
reads. They must stay about the process, stay explainable and stay on the machine of the person who runs
the deck.

## Decision
- **Process, not people.** Every signal is about PRs, workflows, services or decisions. Nothing is ranked or
  scored per person. Where a person appears (WIP above the limit, a PR's author) the list is alphabetical,
  has no order of "worst first", and is meant for a conversation, not for evaluation.
- **Risk is deterministic and explainable.** The PR risk score is a sum of named factors (size, number of
  files, files that change often, files seen in past incident causes, production base, critical paths,
  several features at once, new author). The factors are shown next to the score. No model decides it. High
  risk routes to the owner; medium and low to peer review plus the AI pre-review. The score only routes
  attention; it never blocks or approves anything.
- **Traceability links existing records.** Issue, PRs, deploy, incidents, lessons and decisions are joined
  from data the deck already holds. Suspect PRs for an incident are a hint (merged within a configurable
  window before it); a human confirms with *Mark as cause*.
- **Report and kaizen.** The weekly report is built from the same local data. It proposes at most three
  improvements, each from a measurable signal (flow bottleneck, recurring review finding, recurring
  incident). Adopting one creates a decision with an owner, a date and a baseline, and later reports say
  whether the metric improved. Nothing is adopted automatically.
- **WIP and stale PRs.** A PR is stale only relative to the history of its own status (a percentile, with a
  fallback when there are too few samples), not against a fixed number imposed on every team. The WIP limit
  is off until set.
- **CI and SLOs are read-only.** CI health reads GitHub Actions runs; SLOs read a local file plus a metrics
  source or the deck's own incidents and infra alerts. The deck changes nothing in those systems. An SLO
  that burns raises an alert and a freeze *signal*; it does not stop any deploy.
- **Data stays local.** Scores, reports and audits are stored in the deck's own collections (SQLite by
  default). Titles go through the same masking as the rest of the deck. Nothing is sent to a hosted service.
- **One place to look.** `GET /api/attention` merges what needs the owner (WIP over the limit, stale PRs,
  PRs ready to merge, failing or flaky CI, SLO burning or exhausted, high-risk PRs) into the *Attention*
  block on Today, so the signals do not become more screens to check.
- **Related, separate decisions:** authorizing a merge is its own locked-down path (ADR 0032); inbound
  webhooks only nudge refreshes (ADR 0033).

## Alternatives
- Per-person dashboards of PRs, reviews or cycle time: easy, but they get gamed and erode trust.
- An AI-assigned risk level: harder to explain and to test than a sum of named factors.
- Fixed thresholds for stale PRs and CI failures: simple, but wrong for most teams; percentiles of the
  team's own history adapt, and the fixed values stay as configurable fallbacks.

## Consequences
- The signals are only as good as the data synced; with few PRs the fallbacks apply and the numbers say so.
- Each signal can be tuned or turned off through its variables without affecting the others.
- Adding a new signal means adding a named factor or an attention item, not a new ranking.
