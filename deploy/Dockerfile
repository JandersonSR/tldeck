# TLDeck always-on image. Build from the repository root:  docker build -f deploy/Dockerfile -t tldeck .
FROM node:22-bookworm-slim

# git and the GitHub CLI are optional; the office only needs the Claude Code CLI.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g @anthropic-ai/claude-code

WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci

COPY . .
RUN npm run build

# Non-root user (the "node" user of the base image) and a volume for the SQLite file and backups.
RUN mkdir -p /data /home/node/.claude && chown -R node:node /data /home/node /app
USER node
ENV NODE_ENV=production \
    AGENT_BOARD_DB=/data/data.db \
    TLDECK_BACKUP_DIR=/data/backups
VOLUME ["/data"]

# The server binds 127.0.0.1 on purpose; run the container with network_mode: host (see docker-compose.yml).
CMD ["node", "apps/server/dist/index.js"]
