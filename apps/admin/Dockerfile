# Production image for the admin panel. Build from the repository root:
# `docker build -f apps/admin/Dockerfile -t mondapac-admin .`
#
# server.mjs (ADR-0037 decision 9) always runs, never `next start`/the standalone server.js: it
# starts Next programmatically, so this image ships the full pruned node_modules tree rather
# than a `next build` standalone output. `@mondapac/ui`, `@mondapac/panel-server` and
# `@mondapac/platform-import` are consumed as source (transpilePackages in next.config.ts), so
# their packages/ source must stay on disk at runtime - the whole pruned /repo is copied for
# that reason, same as the API image.
#
# PORT defaults to 3002 (server.mjs); CLIENT_ADDRESS_SOURCE must be set for a reverse proxy or
# load balancer in front of this image (parseClientAddressSource, @mondapac/panel-server).
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

FROM base AS fetch
COPY pnpm-lock.yaml ./
RUN pnpm fetch

FROM fetch AS build
COPY . .
RUN pnpm install --frozen-lockfile --offline
# Builds the admin app and the workspace packages it imports (@mondapac/ui,
# @mondapac/panel-server, @mondapac/platform-import).
RUN pnpm --filter @mondapac/admin... run build
RUN CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts

FROM node:24-alpine AS runtime
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
WORKDIR /repo/apps/admin
ENV NODE_ENV=production
USER node
EXPOSE 3002
CMD ["node", "server.mjs"]
