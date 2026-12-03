# Storefront end-to-end tests

The buyer's purchase path in a real browser (Playwright, Chromium): the buyer site, the API, the
worker and PostgreSQL as they run together, with Stripe in **test mode**. They replace the manual
browser retests of the ops test plan that kept coming back (cart, checkout, card payment), owner
decision of 30 Nov 2026. CI runs them in `.github/workflows/storefront-e2e.yml`.

| File | What it checks | Ops test plan |
|---|---|---|
| `cart.e2e.ts` | Add from search, change the quantity, remove; the page's totals and the API's cart agree | G-34, W-10 |
| `checkout-card.e2e.ts` | Checkout with Pickup, test card 4242 in the Payment Element, the confirmation page, Stripe's events delivered, the order paid in the account; Stripe holds exactly the total shown on Pay | G-35, BUG-040, 041, 044 |
| `checkout-card-refused.e2e.ts` | Declined card 0002 (message, nothing charged, cart kept); 3D Secure card 3155 completed (paid, amount held = shown) and failed (declined, nothing paid) on Stripe's test page | G-36, W-12 |
| `checkout-total.e2e.ts` | A seller's 10% sale shows as Discounts in the checkout summary and Pay charges that total; a price the seller raises while checkout is open is refused once ("Your total changed.", 409 `ordering.price-changed`), then Pay works at the new total. Each test puts its product back | BUG-054 |
| `password-reset.e2e.ts` | Forgot password: the form asks the API for a link and answers the same for an address with no account; the mailed link opens /account/reset-password (fragment removed), the new password is saved, every session ends, the old password is refused, the new one logs in, and the link works once | Buyer sign-in redesign, phase 0 |
| `pickup-code.e2e.ts` | Two Pickup orders of one buyer within a minute: the orders list shows each under its own reference; five wrong codes lock the first (423), "Get a new code" on its order page shows the new code and leaves the second order's code and tries as they were; the seller hands both over | R44, CI candidate 4 |

## How it works

- **Data**: `scripts/e2e/start-stack.sh` runs the operational test data loader with its `ci`
  profile (admin, catalogue, Kedron Family Butchers and Paddington Bakehouse with three offers
  each). Every test makes its own buyer through the API (`support/backend.mjs`), so no test sees
  another's cart or orders.
- **Stripe**: the browser loads the real Payment Element from js.stripe.com with the test-mode
  publishable key and pays with Stripe's test cards (never a real card). Stripe cannot reach the
  test machine, so a test reads the PaymentIntent's real test-mode events back from Stripe and
  posts them, unchanged, to `POST /payments/stripe/webhook/AU`, signed with a secret made for the
  run (the loader's `scripts/ops-data/stripe.mjs`). The API reads the payment again from Stripe
  before it confirms anything.
- **Guards**: test-mode keys only (`sk_test_`/`rk_test_`, `pk_test_`), checked by the script, the
  loader and the API; every URL is local; keys and the signing secret are never printed.
- **No retries, one worker**: a test that fails now and then is fixed at its cause.

## Run it on Linux or WSL

PostgreSQL (roles from `scripts/db/bootstrap-dev.sql`), Redis and Mailpit running, then:

```
pnpm install && pnpm build && pnpm db:migrate
pnpm --filter @mondapac/storefront-e2e exec playwright install chromium
STRIPE_SECRET_KEY=sk_test_... STRIPE_TEST_PUBLISHABLE_KEY=pk_test_... \
  MIGRATION_DATABASE_URL=postgresql://mondapac_migrator:mondapac_migrator@localhost:5432/mondapac \
  OPS_SUPERUSER_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/mondapac \
  scripts/e2e/start-stack.sh
STRIPE_SECRET_KEY=sk_test_... pnpm --filter @mondapac/storefront-e2e e2e
```

The database must be a fresh one (the loader's marker and state); logs and failure screenshots are
in `.local/e2e/`. Behind an HTTPS proxy, add `NODE_USE_ENV_PROXY=1`.

## Real Stripe, not a fake gateway

The ops candidate list asked for a fake Stripe gateway. These tests use Stripe's real test mode
instead, on purpose: the Payment Element, 3D Secure and the PaymentIntent amounts are Stripe's own,
which a fake cannot show. The cost is a network dependency on Stripe in CI (one worker, no
retries, a handful of PaymentIntents per run).

## Not covered yet

The other candidates of the ops test list are recorded in the future-enhancements register
(`docs/future-enhancements/items/FE-20261130-*.json`): storefront parser contract tests (BUG-055),
product cards on seller, brand and search pages (R45), Admin Inbox counters (BUG-053), buy again
(BUG-042), a database test of the payment sweep (BUG-056) and the main pages at 1280 and 375
pixels. Stays manual: Stripe's own hosted pages (S-09) and one real Payment Element check per
release. The tests need js.stripe.com, so they run in CI and on a developer machine, not in a
sandbox that blocks it.
