# Production image for the buyer storefront. Build from the repository root:
# `docker build -f apps/web/Dockerfile -t mondapac-web .`
#
# server.mjs (ADR-0037 decision 9) always runs, never `next start`/the standalone server.js: it
# starts Next programmatically, so this image ships the full pruned node_modules tree rather
# than a `next build` standalone output. `@mondapac/ui` and `@mondapac/panel-server` are
# consumed as source (transpilePackages in next.config.ts), so their packages/ source must stay
# on disk at runtime (scripts/deploy/keep-runtime-files.mjs names every file that stays).
#
# PORT defaults to 3003 (server.mjs); CLIENT_ADDRESS_SOURCE must be set for a reverse proxy or
# load balancer in front of this image (parseClientAddressSource, @mondapac/panel-server).
# GIT_SHA (or SOURCE_VERSION), passed as a build arg, becomes the Next build id and the service
# worker's cache-busting version (next.config.ts); falls back to a timestamp if neither is set.
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

FROM base AS fetch
COPY pnpm-lock.yaml ./
RUN pnpm fetch

FROM fetch AS build
ARG GIT_SHA
ENV GIT_SHA=${GIT_SHA}
COPY . .
RUN pnpm install --frozen-lockfile --offline
# Builds the storefront and the workspace packages it imports (@mondapac/ui, @mondapac/panel-server).
RUN pnpm --filter @mondapac/web... run build
# Installs again, offline from the store `fetch` filled: only the packages this app needs to run, so
# no development tool and no package of another app is in the image.
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
  && CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts --filter "@mondapac/web..."
# Only what the site runs on: no docs, tests, tools or other apps (fails when something is left).
RUN cp scripts/deploy/keep-runtime-files.mjs /tmp/ && node /tmp/keep-runtime-files.mjs web /repo

FROM node:24-alpine AS runtime
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
WORKDIR /repo/apps/web
ENV NODE_ENV=production
USER node
EXPOSE 3003
CMD ["node", "server.mjs"]
