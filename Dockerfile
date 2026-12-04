ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:${NODE_VERSION}-slim
WORKDIR /app
ENV NODE_ENV=production \
    TLDECK_IN_CONTAINER=1 \
    TLDECK_CONFIG_ROOT=/config \
    AGENT_BOARD_DB=/data/data.db \
    AGENT_BOARD_DIR=/data/sessions \
    HOME=/data
COPY --from=build /app/package.json ./
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/lib lib
COPY --from=build /app/bin bin
COPY --from=build /app/node_modules node_modules
RUN mkdir -p /data /config && chown node:node /data
USER node
EXPOSE 9999
VOLUME /data
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.AGENT_BOARD_PORT||9999)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","bin/tldeck.mjs"]
