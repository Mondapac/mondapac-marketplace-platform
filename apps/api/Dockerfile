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

# Kept with devDependencies (the `prisma` CLI included) so `docker build --target migrate` can run
# `pnpm run db:migrate` as a one-off deploy step (docker-compose.prod.yml's `migrate` service);
# `prisma migrate deploy` needs no further build, only the already-generated client and schema.
FROM build AS migrate
CMD ["pnpm", "run", "db:migrate"]

FROM build AS prune
# Prunes devDependencies from node_modules in place, offline from the store `fetch` populated.
RUN CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts

FROM node:24-alpine AS runtime
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY --from=prune --chown=node:node /repo /repo
WORKDIR /repo/apps/api
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "dist/main"]
