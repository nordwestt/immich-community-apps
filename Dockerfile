# syntax=docker/dockerfile:1
# Immich Community Apps: one container, no build step for the server (Node runs TypeScript natively).

FROM node:26-alpine AS build
WORKDIR /src
RUN npm install -g pnpm@12.5.1 --silent
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/manifest/package.json packages/manifest/
COPY packages/server/package.json packages/server/
COPY packages/sdk/package.json packages/sdk/
COPY packages/web/package.json packages/web/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @ica/web... --filter @ica/server...
COPY packages ./packages
RUN pnpm --filter @immich-community-apps/sdk build && pnpm --filter @ica/web build

FROM node:26-alpine AS deps
WORKDIR /app
RUN npm install -g pnpm@12.5.1 --silent
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/manifest/package.json packages/manifest/
COPY packages/server/package.json packages/server/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @ica/server...

FROM node:26-alpine
RUN apk add --no-cache su-exec
ENV NODE_ENV=production \
    NODE_NO_WARNINGS=1 \
    PORT=2284 \
    ICA_DATA_DIR=/data \
    ICA_WEB_DIR=/app/packages/web/dist
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/server/node_modules ./packages/server/node_modules
COPY --from=deps /app/packages/manifest/node_modules ./packages/manifest/node_modules
COPY packages/manifest/package.json packages/manifest/
COPY packages/manifest/src packages/manifest/src
COPY packages/server/package.json packages/server/
COPY packages/server/src packages/server/src
COPY --from=build /src/packages/web/dist packages/web/dist
COPY docker/entrypoint.sh /usr/local/bin/ica-entrypoint
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 2284
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
ENTRYPOINT ["ica-entrypoint"]
CMD ["node", "packages/server/src/index.ts"]
