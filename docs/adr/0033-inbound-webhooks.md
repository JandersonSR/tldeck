# ADR 0033 — Inbound webhooks only nudge the deck to refresh

- **Status:** accepted
- **Date:** 2026-12-04

## Context
The deck learns about changes by polling (sync, infra, office, CI). Polling is simple and safe, but slow to
notice a merged PR, a failed workflow, or a firing alert. Letting external systems tell the deck "something
changed" shortens that delay, but an inbound listener must not become a write path or a new attack surface.

## Decision
- **A second listener, off by default.** It starts only when `WEBHOOKS_PORT` is set (1024-65535, different from
  the deck's own port) and binds to `127.0.0.1` only. The demo mode never starts it.
- **Webhooks are signals, not data.** A valid request triggers an existing refresh (`sync.run()`,
  `ci.refresh()`, `infra.pollOnce()`, `office.tick()`) and returns `204`. The payload is never parsed, stored or
  acted upon, so no write operation is exposed.
- **Routes**
  - `POST /hooks/github`: header `X-Hub-Signature-256` = `sha256=` + HMAC-SHA256 of the raw body with
    `WEBHOOKS_GITHUB_SECRET`. Events `pull_request`, `pull_request_review`, `check_suite`, `workflow_run` and
    `push` trigger a sync, debounced to one run per 10 seconds; `workflow_run` also refreshes CI;
    `deployment_status` polls infra. `X-GitHub-Delivery` ids are remembered (last 1000) so a redelivery is ignored.
  - `POST /hooks/:source` with `grafana`, `generic` or `office`: header named by `WEBHOOKS_SIG_HEADER`
    (default `x-tldeck-signature`) carrying `sha256=<hex>` or `<hex>`, HMAC-SHA256 with `WEBHOOKS_SECRET`.
    `grafana` polls infra, `office` runs an office tick, `generic` only validates.
- **Fail closed.** A route whose secret is not configured answers `404`, as does an unknown source. A bad or
  missing signature is `401`. Signatures are compared with `timingSafeEqual`. More than 60 requests a minute get
  `429`. The body is capped at 1 MB.
- **Nothing sensitive in logs.** Bodies, headers and signatures are never logged; a failed refresh logs only
  the action name. The doctor warns when the port is set without a secret or with a short one (under 32 chars).
- **Reaching it from outside** is the operator's choice: run a tunnel (cloudflared, ngrok or similar) that
  forwards a public URL to `127.0.0.1:<WEBHOOKS_PORT>`, and point the sender at it with the matching secret.
  Without a tunnel the listener is reachable only from the same machine.

## Alternatives
- Bind to all interfaces: exposes the listener to the network without the operator asking for it.
- Parse payloads and apply them directly: faster, but turns a signal into a write path that must be validated
  per event type; polling already gives the same result a few seconds later.
- Reuse the main HTTP server: mixes a signed public-facing surface with the local UI and its origin checks.

## Consequences
- Fresher board and CI data with no new data model; if the tunnel or secret is wrong, polling still works.
- A leaked secret lets someone trigger refreshes (rate-limited, debounced), never read or change deck data.
- Secrets are rotated by changing the env var and restarting the deck.
