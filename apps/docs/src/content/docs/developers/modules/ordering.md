---
title: ordering
description: Checkout, orders, their steps, cancellations, refunds and invoices.
reviewed: 2026-12-31
covers:
  - module:ordering
sources:
  - apps/api/src/modules/ordering/domain/fulfilment-stage.ts
  - apps/api/src/modules/ordering/contracts/ordering.facade.ts
  - apps/api/src/modules/ordering/contracts/permissions.ts
---

`ordering` turns a cart into an order and leads it to its end. For the whole way of one order through all modules, read [One order, step by step](/developers/architecture/order-journey/) first.

## Main ideas

- <i class="i-receipt"></i> **Order.** One payment of one buyer.
- <i class="i-store"></i> **Seller order.** The part of one store. A store accepts, prepares and hands over its own part. Almost every state lives here, not on the order.
- <i class="i-list-checks"></i> **Line.** One variant, a number, and the price, tax and commission **as they were when the order was placed**. They never change again.
- <i class="i-wallet"></i> **Refund.** Money back for a part. It has lines too, so we know which units came back.
- <i class="i-file"></i> **Documents.** Invoice and adjustment note, when they are on.

## The stages of a seller order

| Stage | Meaning |
| --- | --- |
| Awaiting acceptance | Paid. The store has not answered |
| To prepare | Accepted |
| Ready | Packed, waiting for the buyer or the driver |
| Shipped | Handed over |
| Delivered | The buyer has it. Later the store is paid for it |
| Cancelled | Ended before it was handed over, with who ended it |
| Refunded | Everything was given back before it was handed over |

There is one place with this rule, `fulfilment-stage.ts`. Lists and pages read it. Do not write it a second time.

## What talks to it

- The [buyer site](/api/reference/ordering/site/), the [seller panel](/api/reference/ordering/seller/) and the [admin panel](/api/reference/ordering/admin/).
- It asks `cart`, `pricing`, `promotions`, `tax`, `inventory`, `shipping`, `customers`, `sellers`, `payments` and `wallet` at checkout.
- More modules listen to its events than to any other. "Order paid" and "refund succeeded" are the most heard.

## Work in the background

Jobs finish a payment that stopped half way, cancel what nobody answered or collected in time, warn a store before the time is over, finish refunds, write the money into the ledger of `commission-payouts`, issue documents, and build the lists of best sellers and "bought together". How long a store has to answer is set by the Market.

## Example

An order has a part from a butcher and one from a bakery. The bakery accepts. The butcher does not answer in time. The job cancels the butcher's part, gives its stock free, and starts a refund for exactly that part. The buyer gets one mail about it. The bakery's part goes on as if nothing happened.

## When you change it

- Money that was agreed is frozen on the order. Never work it out again from today's prices.
- A refund divides the amounts of the line. Test it with numbers that cannot be divided evenly, such as 3 units for $10.00.
- Every step can be called twice. The second call changes nothing.
- A call to Stripe never happens inside a database transaction.
- An order claims its cart before its money is taken, so two payments of one cart at the same moment are never both taken. Never take money without the claim.

## If something goes wrong

| You see | Look at |
| --- | --- |
| Paid at Stripe, but the order waits | A job asks Stripe ten minutes after checkout and tries again by itself. Then **Accounting › Stripe events** in the admin panel. A failed event can be run again there |
| A refund stays in progress | The job that settles refunds, and the balance at Stripe |
| The buyer gets "Your total changed" | A price moved during checkout. The buyer must agree to the new total |
