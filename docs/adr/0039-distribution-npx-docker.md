# ADR 0039 — Distribution: `npx tldeck` and Docker, prepared and not published

- **Status:** accepted
- **Date:** 2026-12-04

## Context
Today the deck runs from a clone. People also want `npx tldeck` and a container. Publishing to npm or a
registry is a separate decision (name, support, supply-chain), but the plumbing can be prepared and tested
locally.

## Decision
- **`TLDECK_CONFIG_ROOT`.** One folder holds `.env`, the catalog, the SLO file and `office/local`. It
  defaults to the repository root, so nothing changes for a clone. The `tldeck` bin sets it to the current
  folder (or `--config-root`) when unset.
- **A `tldeck` bin** (`bin/tldeck.mjs`): `start`, `doctor`, `demo`, `--env`, `--config-root`, `--online`.
  It refuses to run when the build is missing and checks the Node version.
- **The package stays `"private": true`** so it cannot be published by accident. Publishing later means
  removing that flag, choosing the npm name and deciding whether `hook.js` and `install.js` are included
  (today they are not, so installing hooks needs the clone). `npm run pack:check` lists what would ship.
- **Docker, built locally.** A multi-stage `Dockerfile` (Node slim, runs as `node`, healthcheck on
  `/api/health`) and a `compose.yaml` with a read-only root, `cap_drop: ALL` and `no-new-privileges`. Data
  lives in a volume, `.env` and `office/local` are mounted read-only. Nothing is pushed anywhere.
- **Exception to "the host is not configurable".** The server normally binds `127.0.0.1` only. It binds
  `0.0.0.0` only when `TLDECK_IN_CONTAINER=1` (set by the Dockerfile) **and** the container marker file
  exists (`/.dockerenv` or `/run/.containerenv`). Inside a container the boundary is the published port.
  The Host-header guard still rejects any host other than `127.0.0.1` or `localhost` with the port, which
  is why the host and container ports must be equal.
- **The compose file publishes only on `127.0.0.1`.** Exposing the port on the network (changing the
  mapping to `0.0.0.0` or to a LAN address) is the user's responsibility; the deck has no login and the
  project does not recommend it.
- **The container runs no agents and no hooks.** The image has no `gh` and no `claude` CLI: it needs
  `GITHUB_TOKEN`, and agent runs and the office are unavailable. Session hooks on the host still post to
  the published port. The doctor warns about a missing token inside a container.

## Alternatives
- A configurable `HOST` variable: simple, but one typo exposes an unauthenticated deck.
- Publishing now: premature, and `hook.js`/`install.js` are not packaged.
- Including the `claude` CLI in the image: ships a credential flow the deck does not manage.

## Consequences
- Relative paths in `.env` resolve from `/config` in the container.
- Docker was not verified on every machine; the local check is `npm run pack:check` and the bin tests.
