# ADR 0035 — Service catalog: a local file, owners as teams

- **Status:** accepted
- **Date:** 2026-12-04

## Context
Traceability, SLOs and incidents refer to services by name, and until now the only mapping from a service
to its repositories was the `TRACE_SERVICE_REPOS` variable. Teams also want to see, next to a service, who
owns it, where its runbook is and what it depends on. That information is internal to each team, so it
cannot live in the repository, and it must not become a way to grade people.

## Decision
- **A local JSON file** (`CATALOG_FILE`, relative to the config root; example in `docs/catalog.example.json`).
  The real file is meant to live outside git, e.g. `office/local/catalog.json`, which is already ignored.
- **Owners are teams or roles.** `owner` has `team`, optional `role` and optional `contact` (a URL). There is
  no field for a person, and no screen counts incidents or quality per owner.
- **Strict and explainable validation.** Every object rejects unknown keys; ids are unique; `dependsOn` must
  point to a known id. A dependency cycle or a repo listed in two services is a warning, not an error. An
  invalid file reports only `path: message` of the first problem, never its content, and raises an
  *Attention* item.
- **`TRACE_SERVICE_REPOS` keeps working** and is merged with the catalog (union per service, aliases mapped
  to the same repos), so existing setups do not change.
- **Read-only.** The file is reloaded when it changes (checked at most every 30 seconds). The deck never
  writes it.
- **Used by:** traceability (suspect PRs by service repos), SLOs (`service` field), incidents (service chips
  with tier and runbook) and dependency health (the repos to scan).

## Alternatives
- Store services in the deck's database: editable in the UI, but then the data is hidden from review and
  from version control of the owner's own notes.
- Commit the catalog to the repository: convenient, but it would carry company-specific names.
- Pull the catalog from an external portal: more integration surface for little gain.

## Consequences
- The catalog is only as current as its file; the Attention item catches broken files, not stale ones.
- Adding a field means changing the schema, because unknown keys are rejected on purpose.
