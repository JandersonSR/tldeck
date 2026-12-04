# ADR 0031 — SQLite by default, Mongo opt-in, panel reads the deck over HTTP

- **Status:** accepted
- **Date:** 2026-12-04
- **Amends:** [ADR 0022](0022-sqlite-local-e-modo-demo.md)

## Context
ADR 0022 made SQLite the default only when `MONGO_URI` was absent, so a stray Mongo URI in the environment
silently moved the deck to another database. The companion deploy panel also read the same Mongo, which
forced a database on a tool meant to run on a laptop.

## Decision
- **`STORAGE=auto` is always SQLite.** MongoDB is used only with `STORAGE=mongo` (and a `MONGO_URI` or
  `MONGO_DATABASE_*`). The doctor warns when a Mongo URI is set while the storage is SQLite.
- **Migration is explicit and safe.** `npm run migrate:mongo-to-sqlite` copies the deck's own collections
  (allowlist, legacy names mapped to the new ones) into the SQLite file. It is a dry run by default;
  `--apply` only inserts documents that are missing and never updates, and refuses to run while the deck is
  up. It reads Mongo directly, so it does not rename collections or create indexes there. Output shows
  counts only, never the URI.
- **The panel reads the deck over HTTP.** `GET /api/panel/issues` returns the issues shared with the
  panel, without internal fields (status history, statistics, legacy ids). When `PANEL_READ_TOKEN` is set the
  request needs the `x-panel-token` header, compared in constant time, and fails with 401 even on loopback.
  The panel sends that token as `TLDECK_TOKEN`.
- **`npm run doctor`** checks Node, SQLite, storage, tokens (present or missing and their kind, never the
  value), and the office setup; `--online` also checks GitHub and Discord with a short timeout.

## Alternatives
- Keep `auto` choosing Mongo when a URI exists: surprising and hard to undo.
- Let the panel share the deck's SQLite file: couples two processes to one file and one schema.

## Consequences
- Existing Mongo users set `STORAGE=mongo`, or migrate once and drop the URI.
- The panel no longer needs Mongo at runtime; Mongo stays only as a migration source there too.
- Integration tests keep running against SQLite, and against Mongo in CI (ADR 0023).
