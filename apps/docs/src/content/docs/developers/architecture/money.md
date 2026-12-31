---
title: Money, tax and payments
description: The rules for amounts, and which module does what when money moves.
reviewed: 2026-12-31
sources:
  - packages/shared-kernel/src/**
  - apps/api/src/modules/tax/**
  - apps/api/src/modules/commission-payouts/**
  - docs/adr/0007-*.md
---

Five modules work with money. This page shows how they fit together, and the rules that all of them follow. Read it before you change a price, a total or a payment.

## An amount

An amount is always two things: a whole number of the smallest unit, and a currency.

```json
{ "amount": "4250", "currency": "AUD" }
```

This is $42.50. We never use a number with a decimal point for money, because a computer cannot hold 0.1 exactly. The currency is never guessed: a second Market can have another one, or one without cents.

## Who does what

| Module | Its question |
| --- | --- |
| [`pricing`](/developers/modules/pricing/) | What does this offer cost today? |
| [`promotions`](/developers/modules/promotions/) | Which discount applies, and who pays for it? |
| [`tax`](/developers/modules/tax/) | How much tax is in this line? |
| [`ordering`](/developers/modules/ordering/) | What is the total, and what was agreed? |
| [`payments`](/developers/modules/payments/) | Has the money moved at Stripe? |
| [`commission-payouts`](/developers/modules/commission-payouts/) | How much does each store get, and when? |

`wallet` and `loyalty` keep books of their own for store credit and points.

## From the cart to the payout: an example

Sara buys a cake for $11.00 and bread for $4.00 from one store. The commission is 10%.

1. `pricing` gives today's two prices. A price from the browser is only compared, never used.
2. `tax` finds $1.00 of GST in the cake and none in the bread. In Australia the price already includes it.
3. `ordering` writes the prices, the tax and the commission rate on the order. From now on they never change for this order.
4. Stripe holds $15.00 on the card. The order is paid only when Stripe tells us so in a signed message.
5. Soon after the payment, the worker tells `commission-payouts`. It writes the sale of $15.00 and the commission of −$1.40 in the ledger. The commission is 10% of the price without GST: $10.00 for the cake and $4.00 for the bread. If tax is due on the commission, that is a row of its own.
6. The order is delivered. Now a waiting time starts. After it, the rest goes into the next payout of the store.

If Sara gets a refund for the bread, the program takes the values of the order, not today's rates.

## Rules for the code

- **Freeze.** An order keeps what was agreed: price, tax, commission, delivery fee. A new rate is for new orders.
- **Add rows, never change them.** The ledger, the journals and the tax versions only get new rows. A mistake is put right by a second row that anybody can see.
- **Round once, in one place.** Tax is rounded for each line. A refund of parts never adds up to more than the whole.
- **A key for each call.** Every call that moves money has an idempotency key. The same key twice moves the money once.
- **No answer is not a "no".** If Stripe does not answer, ask Stripe what happened before you try again.
- **The numbers of the law are settings.** Rates, limits and notice times have a start date and are set in the admin panel, under **Settings › Tax rates** and **Settings › Rules**.
- **Two Markets in every test.** The second one has another currency and another rate.

## The nightly check

Each night the program compares our books with Stripe's, and our books with each other. A difference opens a row under **Accounting › Money checks**. It stays open until a person explains it. The program never corrects money by itself.

## What is not open yet

- **Real card payments are off by default.** A production server takes them with `STRIPE_MODE=live` and live keys. Every other server stays in test mode, and a live key stops its start. One database is for one mode only.
- Payouts to stores with real money are closed in code. There is a list of conditions, and the owner opens them.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A total differs by one cent | Something rounds the sum instead of each line |
| Checkout says the price changed | The offer has a new price. This is right: the buyer sees it and decides |
| An order stays unpaid after the card | **Accounting › Stripe events** |
| The numbers of two pages differ | One counts by the day of the sale, the other by the day of the payout |
