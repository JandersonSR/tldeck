# Running TLDeck 24/7

TLDeck is local-first, but the office (agents that answer in chat) is more useful when it never sleeps. This folder has
what you need to keep one deck running on a machine that stays on.

## Where to run it

| Option | Good for | Watch out for |
| --- | --- | --- |
| Old laptop | Free, easy | Sleep and lid-close settings (below), power cuts |
| Mini PC or small home server | Quiet, cheap to run | Needs a UPS if power is unreliable |
| Small VPS | Always on, stable network | The deck holds your chat bot token and your Claude login: harden SSH and keep the box private |

Any Linux with Node.js 22.13+ works. The office needs the Claude Code CLI (`npm install -g @anthropic-ai/claude-code`).

## Setup on Linux (systemd)

```bash
git clone https://github.com/JandersonSR/tldeck.git /opt/tldeck && cd /opt/tldeck
npm ci && npm run build
cp .env.example .env        # fill in what you use; keep the file private (chmod 600)
sudo cp deploy/tldeck.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now tldeck
journalctl -u tldeck -f
```

Edit `User`, `WorkingDirectory`, `EnvironmentFile` and `ReadWritePaths` in the unit to match your paths. `Restart=always`
brings the deck back after a crash or reboot; on `SIGTERM` the office puts running work back in the queue and resumes it
after the restart.

## Setup with Docker

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

The container uses `network_mode: host` because the server binds `127.0.0.1` only. Data lives in the `tldeck-data` volume
(`/data/data.db`, backups in `/data/backups`).

## Claude login on a headless machine

The office runs `claude -p` with your own Claude subscription. Without a browser on the server:

1. On a machine where you are logged in, run `claude setup-token` and copy the long-lived token it prints.
2. Put it in the server's `.env` as `CLAUDE_CODE_OAUTH_TOKEN=...`.

Use your own subscription token, only for yourself: it is a personal credential, so do not share it or use it for other
people. Keep `.env` out of git and readable only by the service user. `npm run doctor` warns when the office is on, there is
no terminal and neither the token nor saved credentials exist (it never prints the values).

## Keep it alive

- **Heartbeat**: set `TLDECK_HEARTBEAT_URL` to the push URL of a monitor (Uptime Kuma, Healthchecks, ...). Only `https` is
  accepted. The deck sends a GET every `TLDECK_HEARTBEAT_SEC` seconds (default 60); the monitor alerts you when it stops.
  The URL may hold a token, so it is never logged.
- **Backups**: set `TLDECK_BACKUP_DIR`. With SQLite storage the deck writes a consistent copy (`tldeck-YYYYMMDD-HHMM.db`) at
  startup and every `TLDECK_BACKUP_HOURS` hours (default 6), keeping the newest `TLDECK_BACKUP_KEEP` (default 14). Run one by
  hand with `npm run backup`. Copy the folder off the machine too.
- **Lid close and sleep (laptops)**: in `/etc/systemd/logind.conf` set `HandleLidSwitch=ignore` and
  `HandleLidSwitchExternalPower=ignore`, then `sudo systemctl restart systemd-logind`. Also disable suspend:
  `sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`.
- **Kill switch**: pause everything from chat with `!office pause` (and `!office resume`, `!office status`) or with
  `POST /api/office/pause-all`.

## Reaching the deck from another machine

The server listens on `127.0.0.1` only, and that cannot be changed. Use an SSH tunnel:

```bash
ssh -L 9999:127.0.0.1:9999 user@your-server
# then open http://localhost:9999
```

Do not put a reverse proxy in front of it: the deck checks the `Host` header and refuses requests whose host is not
`localhost`/`127.0.0.1` on its own port, so a proxy that rewrites `Host` will be rejected.
