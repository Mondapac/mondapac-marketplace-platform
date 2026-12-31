---
title: Local setup
description: Run the API, the worker, the panels and the buyer site on your computer.
reviewed: 2026-12-30
sources:
  - docker-compose.yml
  - package.json#engines
  - scripts/dev-local.bat
---

At the end of this page the whole platform runs on your computer, with an empty database or with sample stores and products.

For the details of what to install, see [Requirements](/developers/get-started/requirements/).

## What you need

| Tool | Version | Check it with |
| --- | --- | --- |
| Node.js | 24.20 or newer | `node --version` |
| pnpm | 10 | `pnpm --version` |
| Docker | any current version, running | `docker info` |
| Git | any current version | `git --version` |

## Windows: one file

1. Clone the repository and open its folder.
2. Start Docker Desktop.
3. Run `scripts\dev-local.bat`. Add `seed` to fill the database with sample stores: `scripts\dev-local.bat seed`. The two panels then show these stores. The buyer site keeps its own built-in sample data.
4. Wait until the window shows the addresses. The API, the worker, the panels and the buyer site each run in a window of their own.

To stop, close the windows and run `docker compose down`.

## Linux and macOS

1. Install and prepare:

   ```bash
   git clone https://github.com/Mondapac/mondapac-marketplace-platform.git
   cd mondapac-marketplace-platform
   cp .env.example .env
   cp apps/seller/.env.example apps/seller/.env.local
   cp apps/admin/.env.example apps/admin/.env.local
   cp apps/web/.env.example apps/web/.env.local
   pnpm install
   docker compose up -d --wait postgres redis mailpit
   pnpm db:migrate
   ```

2. Write a local copy of the Market settings. In this copy the links in mails lead to your own computer:

   ```bash
   STOREFRONT_ORIGIN=http://storefront.localhost:3003 node scripts/dev-panels-market.mjs AU
   export MARKET_CONFIG_DIR=$PWD/.local/markets SERVICE_AREA_CONFIG_DIR=$PWD/.local/service-areas
   ```

3. Start each app in a terminal of its own. An `export` counts only in the terminal where you typed it. So first run the `export` line of step 2 again in the terminal of the API and in that of the worker:

   ```bash
   pnpm dev          # API
   pnpm dev:worker   # worker: mails, events and timed jobs
   pnpm dev:seller
   pnpm dev:admin
   pnpm dev:web
   ```

   The buyer site shows built-in sample data. To see your own database there, set these in `apps/web/.env.local` and start it again:

   ```bash
   API_BASE_URL=http://localhost:3000
   STOREFRONT_HOSTS=http://storefront.localhost:3003=AU
   ```

## Open it

| App | Address |
| --- | --- |
| Seller panel | `http://seller.localhost:3001` |
| Admin panel | `http://admin.localhost:3002` |
| Buyer site | `http://storefront.localhost:3003` |
| API | `http://localhost:3000` (its own reference is at `/docs`) |
| Mail | `http://localhost:8025`. Every mail the platform sends lands here |

Use the `*.localhost` names. A browser shares cookies between two ports of the same name, so with `localhost` alone one panel would sign you out of the other.

To check that the API is well, open `http://localhost:3000/health/ready`.

## Next

- [Create the first admin](/developers/get-started/first-admin/), if your database is empty
- [Try the platform with sample data](/developers/get-started/sample-data/), for stores, products and orders
- [Environment variables](/developers/get-started/reference/environment-variables/), when you want to change something

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| `Unsupported engine` | Node.js is older than 24.20 | Install the version in `.nvmrc` |
| `role "mondapac_migrator" does not exist` | The database is from before the database roles | Delete your **local** database with `docker compose down -v`, then run step 1 again from `docker compose up` |
| The API stops with "The database role was refused by the start-up self-check" | `DATABASE_URL` or `WORKER_DATABASE_URL` names the wrong login, or `.env` is older than the worker's own login | Take both lines from `.env.example` again |
| A panel answers, but every page fails to load | The API is not running | Look at the terminal of the API |
| No mail arrives | The worker is not running | Start `pnpm dev:worker` |

More of them are on [Problems and fixes](/developers/get-started/problems/).

## The documentation site

```bash
pnpm --filter "@mondapac/docs..." build
pnpm --filter @mondapac/docs start
```

Open `http://localhost:3005`. On Windows, run `scripts\docs-local.bat` instead.
