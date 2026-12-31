# Production image for the API (role api | worker | photo-worker, main.ts bootstrap). Build from
# the repository root: `docker build -f apps/api/Dockerfile -t mondapac-api .`
#
# `APP_ROLE` has no default (main.ts refuses to start without it, by design) and is not set
# here: pass it at `docker run`/compose time. `PORT` defaults to 3000 (app-config.ts) and is
# only used by the `api` role; the `worker` and `photo-worker` roles ignore it.
#
# Same base image for build and runtime so the Prisma client's query engine (prisma/schema/
# base.prisma) is downloaded for the right platform (linux-musl on Alpine).
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

# Fetches every package the lockfile names into the local store before any source is copied,
# so this layer is cached across builds that only change application code.
FROM base AS fetch
COPY pnpm-lock.yaml ./
RUN pnpm fetch

FROM fetch AS build
COPY . .
RUN pnpm install --frozen-lockfile --offline
# Generates the Prisma client into apps/api/src/generated/ (gitignored, prisma.config.ts) before
# the TypeScript build; needs no database (prisma.config.ts's placeholder datasource URL).
RUN pnpm run db:generate
# Builds the API and the workspace packages it imports (shared-kernel, platform-import,
# translation-kit); skips the three Next.js apps, which this image does not run.
RUN pnpm --filter @mondapac/api... run build
# The same checks `pnpm build` runs after `pnpm -r build` (scripts/check-built-*.mjs), so a build
# that would fail CI fails this image too.
RUN node scripts/check-built-kernel.mjs \
  && node scripts/check-built-parser.mjs \
  && node scripts/check-built-manifest.mjs

# `docker build --target migrate` runs the migrations as a one-off deploy step (docker-compose.prod.yml's
# `migrate` service). `prisma migrate deploy` needs the `prisma` CLI, a development package of the
# root, with the schema and the migrations, and nothing that is built.
FROM fetch AS migrate-files
COPY . .
# `pnpm fetch` leaves every package in node_modules: start without them.
RUN rm -rf node_modules && CI=true pnpm install --frozen-lockfile --offline --filter .
RUN cp scripts/deploy/keep-runtime-files.mjs /tmp/ && node /tmp/keep-runtime-files.mjs migrate /repo

FROM base AS migrate
COPY --from=migrate-files --chown=node:node /repo /repo
USER node
# The roles first: without them nothing is migrated and nothing is left half-done (scripts/db/require-roles.sql).
CMD ["sh", "-c", "node_modules/.bin/prisma db execute --file scripts/db/require-roles.sql && exec node_modules/.bin/prisma migrate deploy"]

FROM build AS prune
# Installs again, offline from the store `fetch` filled: only the packages this app needs to run, so
# no development tool and no package of another app is in the image.
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
  && CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts --filter "@mondapac/api..."
# Only what the program runs on: no docs, tests, tools or other apps (fails when something is left).
RUN cp scripts/deploy/keep-runtime-files.mjs /tmp/ && node /tmp/keep-runtime-files.mjs api /repo

FROM node:24-alpine AS runtime
WORKDIR /repo
COPY --from=prune --chown=node:node /repo /repo
WORKDIR /repo/apps/api
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "dist/main"]
