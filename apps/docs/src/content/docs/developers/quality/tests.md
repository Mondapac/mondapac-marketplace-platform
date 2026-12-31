---
title: Tests
description: Which kinds of tests there are, where to put yours, and how to run only what you need.
reviewed: 2026-12-31
sources:
  - apps/api/package.json
  - packages/storefront-e2e/README.md
  - scripts/stripe-test/PAY-TEST.md
  - package.json#scripts
---

Tests tell you that your change does what it should, and that nothing else broke. While you work, run only the tests of your part. Run everything once at the end.

## The kinds of tests

| Kind | Where | Needs |
| --- | --- | --- |
| Rules | Beside the code: `*.spec.ts` | Nothing |
| HTTP | `apps/api/test/*.e2e.spec.ts` | Nothing |
| Database | `apps/api/test/db/*.db-spec.ts` | PostgreSQL |
| Outside copy of the audit log | `apps/api/test/anchor/*.anchor-spec.ts` | The `anchor-store` container |
| Screens | Beside the code in the apps and `packages/ui` | Nothing |
| Whole buyer site | `packages/storefront-e2e` | A running platform and Stripe test keys |

## Run them

```bash
# One file of the API
pnpm --filter @mondapac/api test commission-tax

# One file with the database
pnpm --filter @mondapac/api test:db reviews

# One app
pnpm --filter @mondapac/admin test

# Everything
pnpm test
pnpm test:db
```

`pnpm test:db` makes a database for this run and deletes it afterwards. Your own data is safe.

The outside copy of the audit log has a test of its own, because it needs a storage server that is not used for anything else. Run it when you change `s3-anchor-store.ts`:

```bash
docker compose up -d --wait anchor-store
pnpm test:anchor
```

The platform does not send this copy anywhere yet. That needs a storage account of its own first.

## Which test for what

- **A rule** gets a rule test, written before the code. Prices, stock, the states of an order and tax always have one.
- **An endpoint** gets an HTTP test for: right, not signed in, no permission, another store, wrong input.
- **A query, a lock or a check in a table** gets a database test. A stand-in in memory cannot show these.
- **A screen** gets a test of what a person does: type, press, read the message.
- **The way of a buyer** is tested on the whole buyer site, only for the few most important ways.

## Two Markets, always

Tests of rules and of the database run for Australia **and** for an invented Market with another currency, another tax and another language. A test that passes only for Australia has found a mistake.

## Example: a test of a rule

Expected: a cake for $11.00 with 10% tax inside has $1.00 of tax.

1. Give the amount, the rate and "tax inside".
2. Compare the tax with 100 cents and the rest with 1000 cents.
3. Do the same for the second Market, where the tax comes on top.
4. Add the edge: 1 cent, and an amount that does not divide evenly.

## Try a card payment

1. Put the two Stripe **test** keys in `.env`: `STRIPE_SECRET_KEY` and `STRIPE_TEST_PUBLISHABLE_KEY`. A live key is refused: never test with real money.
2. On Windows, start `scripts\ops-local.bat` or `scripts\pilot-local.bat`. The window says "Card payments: ON", or what is missing.
3. Leave the window **MondaPac Stripe events** open. Stripe cannot reach your computer, so this window fetches its messages. Without it, the order waits for the payment for ever.
4. Buy something with the card `4242 4242 4242 4242`, any date in the future and any three digits. `4000 0000 0000 0002` is a card that is refused.
5. Follow the order in the seller panel and the admin panel.

Stripe does not serve every country. If it refuses your network, do not go around that. `scripts/stripe-test/PAY-TEST.md` has a way without Stripe, and all details of this one.

## A test that fails now and then

Find the cause. It is almost always time, shared data or two things at once. Never skip the test, never make it weaker, and do not simply run it again until it is green.

- Hand in a clock. Never wait for real time.
- Each test makes its own data.
- Wait for what should appear, not for a number of seconds.

## If something goes wrong

| You see | Look at |
| --- | --- |
| `test:db` cannot connect | `docker compose up -d --wait postgres`, and `MIGRATION_DATABASE_URL` |
| Many type errors after `git pull` | `pnpm install`, then `pnpm db:generate` |
| Green alone, red with the others | Two tests share data or change the same setting |
| Red only in CI | The time zone, the order, or a slower computer |
