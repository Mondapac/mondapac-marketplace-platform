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
| `sign-up-return.e2e.ts` | Create account with a password in the log-in dialog of a search page; the mailed link, opened in a new tab, confirms the email and takes the buyer back to that search, logged in | john, 23 Dec 2026 |
| `checkout-document.e2e.ts` | Checkout is a page load of its own from the cart, the drawer, a store page, the assistant (its answers written by the test), the 404 page, Back and Forward, and on the way out, also after the bank's page: nothing a shop page ran is there beside the card fields. A quantity changed just before Checkout, the delivery choice, a discount code and a mailed code on its way are kept | Guest sign-up PR 4.1a |
| `checkout-guest.e2e.ts` | A guest with a cart creates an account in checkout's Account step: email, the mailed code after a reload (one mail only), Welcome, then the delivery address with the same cart | Guest sign-up PR 2.1 |
| `checkout-summary-fits.e2e.ts` | The checkout summary of two sellers with long names stays inside its card, in both reading directions | john, 31 Dec 2026 |
| `seller-onboarding.e2e.ts` | Seller sign-up, computer and phone: name and email on `/sell`, the mailed code on the seller panel (a wrong one first; on the phone after a reload), a password once, then the application; an email that has an account sees the same pages until the right code | Seller sign-up PR 1.2 |
| `sign-in-before-script.e2e.ts` | A seller sign-in sent with JavaScript off is a POST: neither the email nor the password reaches the address | Hassan, 26 Dec 2026 |
| `pickup-code.e2e.ts` | Two Pickup orders of one buyer within a minute: the orders list shows each under its own reference; five wrong codes lock the first (423), "Get a new code" on its order page shows the new code and leaves the second order's code and tries as they were; the seller hands both over | R44, CI candidate 4 |
| `courier.e2e.ts` | Scheduled courier orders with the test fleet (`fake_test`): booked when the store accepts, then ASSIGNED, ON_ROUTE (shipped) and DONE (delivered) with the courier on the admin order page and under Shipments > Delivered; LOST reaches Problems and the menu badge, and "Book another courier" asks the two-step code and answers that no other fleet could take it; CANCELLED reaches Problems; a booking the fleet did not answer is flagged and "Mark as checked" (two-step code) clears it; Fleet board and Delivery costs show the deliveries; courier and pickup order pages open without errors | E2E-4, BUG-F fulfilment test 4 Dec 2026 |
| `panel-menu-scroll.e2e.ts` | The admin panel's side menu in a short window with scrollbars that take up space (as on Windows): only the list scrolls, with every group open and as an icon rail, left to right and right to left | john, 30 Dec 2026 |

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
- **Admin panel**: the stack also serves the admin panel on `admin.localhost:3002`; courier tests
  sign the loader's admin in with password and a two-step code (`support/admin.ts`). A code is
  accepted once, so the helpers wait for an unused 30-second step (`.local/e2e/totp-step`).
- **Seller panel**: served on `seller.localhost:3001` for seller sign-up. It and the buyer site call the API
  on the machine's own address and sign the client address (ADR-0037), as in production; everything on
  `localhost` (loader, helpers, admin panel) stays unsigned.
- **Test fleet**: `LOCAL_FAKE_TEST_FLEET=1` gives the local Market file the in-memory fleet
  `fake_test` (Greater Brisbane, every method; never registered when `NODE_ENV` is production).
  Its Market `settings` make the worker's booking non-idempotent and answer "unavailable" for
  postcode 4006, so a booking with an unknown outcome can be made on purpose. The fleet's status
  reports reach the API through its own signed webhook,
  `POST /shipping/carriers/fake-test/webhook/AU` (header `x-fake-test-signature`, HMAC-SHA256 of
  the body with `FAKE_TEST_FLEET_WEBHOOK_SECRET`, made for each run and masked; the route answers
  as if the fleet were off without it).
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
