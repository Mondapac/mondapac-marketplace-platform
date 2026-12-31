---
title: Problems and fixes
description: "What usually goes wrong on a developer's computer, by what you see."
reviewed: 2026-12-31
sources:
  - apps/api/src/check-database-role.ts
  - apps/api/src/platform/config/app-config.ts
---

Look for what you see. If it is not here, read the first error in the terminal of the API: later errors are often only its result.

## The API does not start

| You see | Why | What to do |
| --- | --- | --- |
| `APP_ROLE` is missing | There is no default role | Set it to `api`, `worker` or `photo-worker` |
| `HOSTED_MARKETS` is missing | The API never guesses a Market | Set `HOSTED_MARKETS=AU` |
| "The database role was refused by the start-up self-check" | `DATABASE_URL` has the wrong login, or the rules of the roles changed. `worker_group_missing` means that the worker has the login of the API | Take the lines `DATABASE_URL` and `WORKER_DATABASE_URL` of `.env.example`, then run `pnpm db:bootstrap` once. If it says that the database is too old, start with an empty one |
| `MIGRATION_DATABASE_URL: must not be set for the application`, or the same for `WORKER_DATABASE_URL` | The app may not hold the rights of the owner or of another program | Remove the variable from the terminal. In `.env` it may stay |
| A Stripe key is refused | It is a live key, and this server is in test mode | Use a key that starts with `sk_test_` |
| `EADDRINUSE` | An old copy still runs on the port | Stop it, then start again |

## The API answers with an error

| You see | Why | What to do |
| --- | --- | --- |
| `market.header-missing` | The request has no Market | Send `x-market-id: AU` |
| `client-address.untrusted` | The API takes requests only from our apps here, and this one is not signed | Empty `TRUSTED_BFF_CIDRS` and `CLIENT_ADDRESS_KEYS` on your computer |
| `access.denied` | Your role lacks the permission | Look it up in [Permissions](/developers/architecture/reference/permissions/) |
| `second-factor.required` | The action asks for a new two-step code | See [Sign-in and permissions](/api/start/sign-in/) |
| `429` | Too many requests from one IP address | Wait as many seconds as `Retry-After` says |

## The screens look wrong

| You see | Why | What to do |
| --- | --- | --- |
| Signing in to one panel signs you out of the other | You use `localhost` for both | Open `seller.localhost:3001` and `admin.localhost:3002` |
| The buyer site shows products you did not make | It shows its built-in samples | Set `API_BASE_URL` and `STOREFRONT_HOSTS`. See [Local setup](/developers/get-started/local-setup/) |
| A new product is not in the search | The worker updates the search index | Start `pnpm dev:worker` |
| A text shows its key, such as `orders.title` | The list of texts is old | Run `node scripts/check-panel-messages.mjs --write`. See [Texts and translations](/developers/apps/texts/) |

## After `git pull`

Run these four. They fix most errors about a missing column, a missing package or a missing type:

```bash
pnpm install
pnpm db:generate
pnpm db:bootstrap
pnpm db:migrate
```

An `.env` from before 31 December 2026 has no `WORKER_DATABASE_URL`: copy this line from `.env.example`, or the worker does not start. On Windows `scripts\dev-local.bat` does all of this for you, and in a codespace `bash .devcontainer/setup.sh`.

Then start the API and the worker again. The worker has no automatic reload.

## Start with an empty database

This deletes **everything in your local database**. Nothing else is touched.

```bash
docker compose down -v
docker compose up -d --wait postgres redis mailpit
pnpm db:migrate
```
