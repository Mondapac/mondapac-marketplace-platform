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

1. Do steps 1 and 2 of [Local setup](/developers/get-started/local-setup/#linux-and-macos).
2. Mark the database as a test database. Without the mark the loader does nothing:

   ```bash
   node scripts/ops-data/mark-database.mjs
   ```

3. Write the local Market settings with a higher limit for sign-up mails, because all sample people come from your one computer:

   ```bash
   STOREFRONT_ORIGIN=http://storefront.localhost:3003 LOCAL_MAIL_ORIGIN_LIMIT=200 \
     LOCAL_SIGN_IN_ORIGIN_LIMIT=300 node scripts/dev-panels-market.mjs AU
   ```

4. Start the API and the worker, with the two variables of Local setup and the catalogue seed off:

   ```bash
   export CATALOG_SEED_JOBS_OFF=catalog.seed-category-tree,catalog.seed-attributes,catalog.seed-cultures
   ```

5. Build the API once, then run the loader: `node scripts/ops-data/index.mjs`.

You can stop the loader and run it again. It makes only what is missing.

## Orders need a Stripe test key

The sample orders are paid with the test cards of Stripe. Put these three into `.env`, then start the API and the loader again:

| Variable | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | Your **test** key. A live key is refused |
| `STRIPE_PAYMENT_METHOD_CONFIGURATION` | The cards-only configuration from your Stripe test dashboard |
| `STRIPE_WEBHOOK_SECRET` | Any value of your own that starts with `whsec_` |

Without them the loader leaves the orders out and builds the rest. No real money moves in test mode.

## A smaller set

Add `--profile ci` to the loader for a small set: the same categories, two sellers that can sell and one in every other state. The checks of a pull request use it. It has no orders and needs no Stripe key.

## Example

You changed the page of an order and want to see it with a paid order. Run `scripts\ops-local.bat update`, then `scripts\ops-local.bat refresh`. The admin panel now shows orders of today under **Orders**: some paid, one ready, one collected and one cancelled.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "The database holds other data" | It is not a database of this loader | Use another database, or `reset` if you can lose the data |
| The loader waits up to 15 minutes at the orders | The API lets one address hold stock for only so many checkouts | Wait. It goes on by itself |
| "a reset has not finished" | An earlier run stopped half way | `node scripts/ops-data/ops.mjs unlock`, then `reset` |
| `fast` refuses the copy | The code has newer migrations than the copy | Run `reset` once |
