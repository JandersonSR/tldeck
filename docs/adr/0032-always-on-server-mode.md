# ADR 0032 — Always-on server mode: heartbeat, backups, deploy and graceful shutdown

- **Status:** accepted
- **Date:** 2026-12-05

## Context
The agent office (ADR 0029) runs `claude -p` on the owner's machine and stops when that machine sleeps. To answer
in the team chat at any hour, the deck has to run on a machine that stays on (an old laptop, a mini server or a
small VPS), survive crashes and reboots, keep its data safe, and tell the owner when it stops. The office also
needs a Claude login on a machine with no browser. The change must stay optional: with the new variables unset,
behavior is the same as before.

## Decision
- **Heartbeat to a push monitor.** `TLDECK_HEARTBEAT_URL` (https only) receives a plain `GET` every
  `TLDECK_HEARTBEAT_SEC` seconds (15 to 3600, default 60), with a 10 s timeout. The first beat is sent at start.
  A failure streak logs one warning and one recovery message. The URL may carry a token, so it is never logged
  and error messages are reduced to the error name.
- **SQLite backups.** With `TLDECK_BACKUP_DIR` set and SQLite file storage, the deck writes
  `tldeck-YYYYMMDD-HHMM.db` (UTC) with `VACUUM INTO` at startup and every `TLDECK_BACKUP_HOURS` (1 to 168,
  default 6). Rotation keeps the newest `TLDECK_BACKUP_KEEP` files (default 14) and only touches files named like
  the backups. A backup is skipped when a file of the same minute already exists. A failed backup only warns.
  `npm run backup` runs one by hand. Backups are off for MongoDB and for in-memory storage.
- **Deploy in two forms, both generic.**
  - `deploy/Dockerfile`: `node:22-bookworm-slim`, `npm ci`, `npm run build`, the Claude Code CLI installed
    globally, a non-root user (`node`), `/data` as a volume, `AGENT_BOARD_DB=/data/data.db` and
    `TLDECK_BACKUP_DIR=/data/backups`.
  - `deploy/docker-compose.yml`: `network_mode: host` (the server binds `127.0.0.1` and that cannot be changed),
    `restart: unless-stopped`, `env_file: ../.env`, a `stop_grace_period` of 30 s.
  - `deploy/tldeck.service`: a systemd unit with `Restart=always`, `RestartSec=5`, `TimeoutStopSec=30`, an
    `EnvironmentFile`, and hardening (`NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=full`,
    `ProtectHome=read-only`, a short list of `ReadWritePaths`).
- **OAuth token passthrough for the owner's own subscription.** `CLAUDE_CODE_OAUTH_TOKEN` (made with
  `claude setup-token`) is added to the runner's base environment, so office runs keep it when the environment is
  an allowlist. It is a personal credential for the owner only. `ANTHROPIC_API_KEY` is still removed from the child
  environment unless the office uses the API engine. `npm run doctor` warns when the office is on, there is no
  terminal, and neither the token nor `~/.claude/.credentials.json` exists. It never prints values.
- **Session resume** is part of the same runner change: `RunSpec.resumeSessionId` adds `--resume <id>`
  (used by follow-ups, see ADR 0033).
- **Graceful shutdown.** `SIGINT` and `SIGTERM` call `app.close()` once. The office stops its gateway, cancels its
  running children, puts their entries back in the queue without using an attempt, and waits until the pool is
  idle. The webhook listener closes, and the heartbeat and backup timers stop. The unit and the compose file give
  the process 30 s for this.
- **Doctor checks** (`npm run doctor`) report the heartbeat URL (set, off, or invalid), the backup folder
  (writable, or a storage or path problem) and the office headless login. They never print values.

## Alternatives
- **Bind the deck to all interfaces, or put a reverse proxy in front.** Rejected: the loopback-only binding and the
  `Host` header check are the security boundary. A proxy that rewrites `Host` is refused by design. Remote access
  goes through an SSH tunnel (`deploy/README.md`).
- **Docker with a bridge network and published ports.** Rejected for the same reason: the port would have to be
  published on an address the server refuses to bind.
- **Only systemd, or only Docker.** Both are provided. The systemd unit suits a laptop or a VPS, and the image
  suits a box that already runs containers.
- **A database service instead of the SQLite file.** Rejected for this scope. A file copy made with `VACUUM INTO`
  is consistent, needs no extra service, and can be copied off the machine.
- **Logging in on the server with a browser.** Not possible on a headless machine. The long-lived token is the
  supported path; saved credentials still work when they exist.

## Consequences
- The deck is only as available as the machine and its network. The heartbeat tells the owner when it stops; it
  does not restart it. Restarts are the job of systemd or the container runtime.
- Backups live on the same machine by default. Copying the backup folder off the machine is the owner's job.
- The office's token is a personal credential. It must stay in a private `.env` (mode 600 in the unit setup).
- Running the office on an always-on machine makes the owner's Claude quota available at all hours. Per-agent
  budgets and the global daily cap (ADR 0033) apply in the same way.
- Outside the Docker image (which sets `TLDECK_BACKUP_DIR`), a deployment with none of the new variables runs
  nothing new: no heartbeat, no backups, no listener.
