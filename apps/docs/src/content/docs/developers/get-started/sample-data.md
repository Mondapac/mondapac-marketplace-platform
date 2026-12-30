---
title: Try the platform with sample data
description: Fill your local database with stores, products, buyers and orders, and bring it back when you broke it.
reviewed: 2026-12-30
sources:
  - scripts/ops-local.bat
  - scripts/ops-data/index.mjs
  - scripts/ops-data/ops.mjs
  - scripts/ops-data/refresh.mjs
---

An empty platform shows little. This page fills your **local** database with a whole marketplace: categories, 22 sellers, about 100 products, buyers, orders, pages and reviews. The loader creates everything through the API, the way a person would, so every rule, email and request in the inbox is real.

Use it only on your own computer. The loader refuses any other database.

## Windows

| Command | What it does |
| --- | --- |
| `scripts\ops-local.bat` | Starts everything and fills what is missing. The first run takes minutes |
| `scripts\ops-local.bat update` | After `git pull`: installs, migrates and starts. Deletes nothing |
| `scripts\ops-local.bat refresh` | Adds the orders of today, so that dashboards are not empty |
| `scripts\ops-local.bat fast` | Brings the saved copy back, in seconds |
| `scripts\ops-local.bat reset` | **Deletes the local database** and builds everything again |

`reset` and `fast` replace what is in the database. If it holds data that is not from this loader, `reset` stops and asks you to type YES.

## Linux and macOS

1. Do step 1 of [Local setup](/developers/get-started/local-setup/#linux-and-macos), not step 2.
2. Mark the database as a test database. Without the mark the loader does nothing:

   ```bash
   node scripts/ops-data/mark-database.mjs
   ```

3. Write the local Market settings. They allow more sign-ups from one computer than usual, because all sample people come from yours:

   ```bash
   STOREFRONT_ORIGIN=http://storefront.localhost:3003 LOCAL_MAIL_ORIGIN_LIMIT=200 \
     LOCAL_SIGN_IN_ORIGIN_LIMIT=300 node scripts/dev-panels-market.mjs AU
   ```

4. Open two terminals, one for the API and one for the worker. In **each** of them, first run these lines:

   ```bash
   export MARKET_CONFIG_DIR=$PWD/.local/markets SERVICE_AREA_CONFIG_DIR=$PWD/.local/service-areas
   export CATALOG_SEED_JOBS_OFF=catalog.seed-category-tree,catalog.seed-attributes,catalog.seed-cultures
   ```

   Then start `pnpm dev` in the first and `pnpm dev:worker` in the second.
5. In a third terminal, build the API once and run the loader:

   ```bash
   pnpm --filter @mondapac/api build
   node scripts/ops-data/index.mjs
   ```

6. To look at the result, start each app in a terminal of its own. Without `API_BASE_URL` the buyer site shows built-in samples and asks nobody:

   ```bash
   pnpm dev:seller
   pnpm dev:admin
   API_BASE_URL=http://localhost:3000 pnpm dev:web
   ```

You can stop the loader and run it again. It makes only what is missing. The other words of the Windows file do this here:

- **update**: `git pull`, `pnpm install`, `pnpm db:migrate`, then start the API and the worker again.
- **refresh**: `node scripts/ops-data/refresh.mjs`, while everything runs.
- **reset**: stop the API and the worker, empty the database as on [Problems and fixes](/developers/get-started/problems/), delete the folder `.local/ops-data`, then begin again at step 2.

## Sign in

All these people are invented, and exist only in your local database.

| Who | Email | Where |
| --- | --- | --- |
| Admin | `admin@ops.example` | `admin.localhost:3002` |
| Second admin | `reviewer@ops.example` | `admin.localhost:3002` |
| A store, Kedron Family Butchers | `amina@kedron.ops.example` | `seller.localhost:3001` |
| A buyer, only when the orders were loaded | `alex.nguyen@buyers.example` | `storefront.localhost:3003` |

- **Password.** All of them have the same one. It is the value `SAMPLE_PASSWORD` in `scripts/ops-data/index.mjs`. To choose your own, set `OPS_PASSWORD` before the first run.
- **Two-step code of an admin.** The loader saved the secret of each admin in `.local/ops-data`. Enter it by hand in your authenticator app as a new account. The app then shows the codes.
- **More people** are in `scripts/ops-data/scenarios/AU`, in `sellers.mjs` and `buyers.mjs`.

## Orders need a Stripe test key

The sample orders are paid with the test cards of Stripe. Put these into `.env`, then start the API and the loader again:

| Variable | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | Your **test** key. A live key is refused |
| `STRIPE_PAYMENT_METHOD_CONFIGURATION` | The cards-only configuration from your Stripe test dashboard |
| `STRIPE_WEBHOOK_SECRET` | Any value of your own that starts with `whsec_` |
| `STRIPE_TEST_PUBLISHABLE_KEY` | Your test key that starts with `pk_test_`. The checkout needs it to show the card fields |

Without them, the Windows file leaves the orders out and builds the rest. On Linux and macOS, name the parts yourself: `node scripts/ops-data/index.mjs --only admin,catalog,languages,sellers,products,content`. No real money moves in test mode.

## A smaller set

Add `--profile ci` to the loader for a small set: the same categories, two sellers that can sell and one in every other state. The checks of a pull request use it. It has no orders and needs no Stripe key.

## Example

You changed the page of an order and want to see it with a paid order. Run `scripts\ops-local.bat update`, then `scripts\ops-local.bat refresh`. The admin panel now shows orders of today under **Orders**: two paid, two ready, one collected and one cancelled. This needs the Stripe test key.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "The database holds other data" | It is not a database of this loader | Use another database, or `reset` if you can lose the data |
| The loader waits some minutes at the orders | The API limits how many checkouts one computer can start | Wait. It goes on by itself |
| "a reset has not finished" | An earlier run stopped half way | `node scripts/ops-data/ops.mjs unlock`, then `reset` |
| `fast` refuses the copy | The code has newer migrations than the copy | Run `reset` once |
