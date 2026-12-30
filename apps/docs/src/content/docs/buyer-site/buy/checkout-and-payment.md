---
title: Checkout and payment
description: The way from the cart to a paid order, when stock is held and money is taken, and what to do when a payment hangs.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - web:/checkout
  - web:/checkout/confirmation
  - web:/checkout/not-completed
  - web:/checkout/success
sources:
  - apps/web/src/checkout/**
  - apps/web/messages/en.json#checkout
  - docs/modules/storefront/storefront.md
---

Checkout turns a cart into one paid order with a part for each store. The most important rule for the team: **before you say anything about money, look at the order.**

- <i class="i-lock"></i> **Where on the site:** `/checkout`. After paying: `/checkout/confirmation`, or `/checkout/not-completed`. A buyer whose bank opened a page of its own comes back to `/checkout/success`.
- <i class="i-users"></i> **Who sees it:** buyers who are logged in. A guest logs in or creates an account as the first step, in the same page.

![Checkout with the delivery address, the delivery methods of a store and the order summary](../../../../assets/buyer/checkout.webp)

## The steps

1. **Address.** Checkout asks whether we deliver there. If it cannot find out, it does not go on: an address is never accepted by guess.
2. **Delivery for each store.** Prices come from the delivery rules and the couriers, see [Delivery methods and areas](/buyer-site/buy/delivery/).
3. **Card.** The fields belong to Stripe. Card numbers never reach our servers.
4. **Pay.** The server checks price, stock, delivery, address and discount once more. If something changed, it stops, says what, and charges nothing.
5. **Confirmation.** The page waits some seconds for the answer of Stripe. Then the cart is empty and the email goes out.

**The full amount is taken when the buyer pays.** If a store cannot fill its part, that part is refunded.

## Stock and time

The goods are held from the moment the buyer selects **Pay**, for a short time. How long an order may stay unpaid is a setting: [How long a customer has to pay](/admin/settings/payment-time-limit/). A late payment goes through only if the goods are still there.

## Why checkout looks different

Checkout loads as a page of its own. On a phone or a small tablet the menu and the bar at the bottom are gone, so that nothing stands in the way of **Pay**. Popups, the assistant, the quick sign-in with Google and Google Analytics do not run there, also when the buyer accepted analytics cookies. So Google Analytics counts no visits of checkout. Do not ask for a popup, a banner or a chat there: this is on purpose, for the safety of the cards.

## When a payment hangs

| What the buyer sees | What it means | What to do |
| --- | --- | --- |
| "Your card was declined." | The bank said no. Nothing was charged | The buyer asks the bank or uses another card |
| **Payment not completed** | The buyer stopped, or the bank page was closed | Nothing was ordered. The cart is still there |
| "We are still confirming your payment." | The answer has not come. **The card may be charged** | Tell the buyer **not to pay again**. Look for the order in the admin panel |
| "These items are already ordered." | The buyer tries to pay the same cart twice | Send the buyer to the order. Nothing was charged now |
| "This item is in high demand right now." | Others hold the last pieces | Try again in some minutes |
| "Too many payment attempts." | Protection against misuse | Wait for the time on the page |

If the bank shows a payment and there is no order, use [Find the order of a payment](/admin/accounting/find-the-order/).

## Example

A buyer calls: "I paid, but it says you are still confirming." Tom does not say "pay again". He opens **Customers**, types the start of the email address and looks at the orders of the customer. Two minutes later the order is there, paid. The answer of the bank was slow. Tom reads the order number to the buyer and closes the call.
