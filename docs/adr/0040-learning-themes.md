# ADR 0040 — Learning themes: by theme, never by person

- **Status:** accepted
- **Date:** 2026-12-04

## Context
Review findings, incidents and postmortem lessons show where the team could learn something. Turning that
into "who needs training" would be unfair, easy to game and against ADR 0034. The same data grouped by
theme gives a tech lead a useful list of study topics.

## Decision
- **Grouped by theme only.** The computation receives no author, owner or login field, and its output has
  none. A test asserts the serialized output contains no such keys.
- **Sources and weights.**
  - Review findings **accepted** by the owner, from review runs that are not evals, weighted by severity
    (blocker 5 down to note 1).
  - Incidents, classified by their title, root cause and narrative, weighted by severity (sev1 5, sev2 3,
    sev3 2, sev4 1).
  - Postmortem lessons, one line or sentence each, weight 2.
- **Classification by keywords** (Portuguese and English) into twelve themes: security, tests,
  error-handling, validation, performance, observability, deploy-release, config-infra, data-migrations,
  dependencies, naming, other. It is approximate on purpose and explainable; incidents have no category
  field and none was added.
- **Noise control.** Themes below `LEARNING_MIN_EVIDENCE` evidence items and `other` are dropped; the top 5
  remain, each with up to 3 masked examples (titles of incidents or findings) and 2 to 3 generic study
  topics. Trend compares with the previous window of the same length (`LEARNING_WINDOW_DAYS`).
- **Where it shows:** *Metrics → Learning themes* and a section in the weekly report (Markdown included).
- **Local.** Computed on demand from the deck's collections; nothing is stored or sent elsewhere.

## Alternatives
- Per-person skill gaps: rejected, see Context.
- A model that classifies findings: harder to explain and to test than keyword rules.

## Consequences
- Wrong classifications are possible; the evidence counts and examples let the reader judge.
- A new theme means a new rule and a topic list, not a schema change.
