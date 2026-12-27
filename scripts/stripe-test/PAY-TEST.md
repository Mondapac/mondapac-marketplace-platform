# Try a card payment by hand (Stripe test mode)

How a person pays for an order on a local stack and follows it to the end: checkout, card, 3-D
Secure, a declined card, the order in the seller and admin panels, the refund, the payout account.
Test mode only: no real card and no real money. A live key is refused.

## Where it can run

The card fields run in the buyer's browser and talk to Stripe from there, and the API talks to Stripe
from its own machine. **Both** must be in a place Stripe serves. Where Stripe refuses the network, the
start says so ("Stripe does not serve the network of this computer") and card payments stay off;
do not go around that refusal, it puts the company's Stripe account at risk.

| Where the platform runs | Who can type the card |
|---|---|
| A computer in a place Stripe serves (`scripts\pilot-local.bat`) | The person at that computer |
| A codespace (`.devcontainer/README.md`), shared with `share.sh on` | Anybody with the address whose own network Stripe serves |

In a shared codespace the mail is not shared, because Mailpit holds every sign-in code: the
codespace's owner opens it and gives a tester their own confirmation link. Never make its port public.

A person whose network Stripe does not serve can walk the same path with the stand-in, at the end of
this page. Everybody else can follow the orders in the panels: those pages do not talk to Stripe from the browser.

## Set it up once

1. In the Stripe Dashboard, in the test account (sandbox), open Developers, API keys.
2. Put the two test keys in `.env` in the repository's folder (never in a chat, a pull request or the
   repository):

   ```
   STRIPE_SECRET_KEY=sk_test_...
   STRIPE_TEST_PUBLISHABLE_KEY=pk_test_...
   ```

   In a codespace, save the same two names as Codespaces secrets instead.
3. Start as usual: `scripts\pilot-local.bat` (or `scripts\ops-local.bat`). It deletes nothing. The
   window says `Card payments: ON, Stripe test mode`, or what is missing.

Everything else is made for you (`local-setup.mjs`): the cards-only configuration and the webhook
secrets, kept in `.local/stripe.env`. No webhook has to be made in the Stripe Dashboard.

Leave the window **MondaPac Stripe events** open. Stripe cannot reach a local machine, so this window
(`forward-events.mjs`) brings Stripe's events to the platform. If it was closed, start again: it sends
what happened in the last 24 hours. It signs them with the secrets of `.local/stripe.env`, so save nothing under **Stripe
webhooks** in Settings, Connections of a local copy: the page wins, and every event would be refused.

## Test cards

Any future expiry date, any three digits, any name.

| Card number | What happens |
|---|---|
| `4242 4242 4242 4242` | Paid |
| `4000 0025 0000 3155` | 3-D Secure: Stripe shows a test page; choose Complete or Fail |
| `4000 0000 0000 0002` | Declined: the page says so, nothing is charged, the cart stays |

## The path to walk

1. Buyer site, `http://storefront.localhost:3003`: create an account, open the confirmation mail in
   Mailpit (`http://localhost:8025`), add a product and go to checkout.
2. Choose Pickup, or a delivery method that is offered, then pay with a card from the table.
3. The confirmation page first says that the payment is being confirmed. A few seconds later (at most
   about a minute) the money is taken from the card, the order is confirmed and the mail is in Mailpit.
4. Seller panel: the order is there. Accept it and mark it ready.
5. Admin panel, Orders: the same order with its payment. Cancel and refund it there (the panel may ask
   for a two-step code). The refund is also in the Stripe Dashboard, in the test account.
6. Seller panel, payout account (optional): the seller first needs an authenticator app on the account
   (two-step sign-in), then the page opens Stripe's own form, which offers test data. Back in the panel,
   the state changes within about a minute.

## When something is wrong

| What you see | Cause |
|---|---|
| `Card payments: OFF` at the start | The next line names it: a missing key, a wrong key, or the network |
| No card fields at checkout | `STRIPE_TEST_PUBLISHABLE_KEY` is missing, or the browser's network is refused |
| Every card is refused | The two keys are not from the same Stripe account |
| The page stays on "We are confirming your payment" | The window MondaPac Stripe events is closed, or the worker is not running |

## Without Stripe: the stand-in

`scripts\pilot-stand-in.bat` starts the pilot with a stand-in for Stripe on this computer, for a person
whose network Stripe does not serve. **It is not Stripe**: no card is charged, no money moves, and a
payment that works here says nothing about Stripe itself. It needs no key and no call leaves the
computer: the API, the worker and the events window send every Stripe call to the window
**MondaPac Stripe stand-in**. Leave that window and **MondaPac Stripe events** open.

- Walk the path above. The card fields carry a yellow note and take only the test cards of the table (and
  `5555 5555 5555 4444`, `3782 822463 10005`); any other number is refused on the page and sent nowhere.
- 3-D Secure opens a small dialog: Complete or Fail.
- `http://127.0.0.1:4010` lists the payments and refunds, in place of the Stripe Dashboard.
- The payout account opens a page of the stand-in with one button that fills in test details.
- Not covered: disputes, Apple Pay, Google Pay, and every other thing Stripe itself decides.

The orders and a payout account made this way stay in this computer's data, and Stripe does not know
them: with real test keys later, those orders cannot be refunded and that seller's payout account cannot
be opened. Build the pilot's data again (`scripts\pilot-local.bat build`) before trying real keys on the
same seller. It is the same the other way round: the stand-in does not know a payment or a payout account
made at Stripe. `scripts\pilot-local.bat` starts without the stand-in again.
