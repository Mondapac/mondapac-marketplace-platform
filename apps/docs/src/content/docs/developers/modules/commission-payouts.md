---
title: commission-payouts
description: "What each store is owed: the ledger, the commission, holds, payouts and disputes."
reviewed: 2026-12-30
covers:
  - module:commission-payouts
sources:
  - apps/api/src/modules/commission-payouts/domain/ledger.ts
  - apps/api/src/modules/commission-payouts/domain/commission.ts
  - apps/api/src/modules/commission-payouts/contracts/permissions.ts
---

This module keeps the books between Mondapac and its stores. It decides **how much** a store gets and **when**. `payments` then moves the money.

## Main ideas

- <i class="i-list-checks"></i> **Ledger.** One row for each fact about money: a sale, a delivery fee, commission, the tax on it, and what a refund takes back. A row is never changed. A mistake is put right by a new row.
- <i class="i-sliders"></i> **Commission rate.** A general rate of the Market, a difference for a category, or a rate of one store's own. Each is a value with a start date.
- <i class="i-lock"></i> **Hold.** Money that may not go out: for a whole store or for one order.
- <i class="i-wallet"></i> **Payout.** Several delivered orders of one store, sent as one transfer.
- <i class="i-check"></i> **Money check.** Each night our books are compared with Stripe's, and our books with each other. A difference stays open until somebody explains it.

## The way of a payout

A normal payout is pending, then being sent, then sent, then paid. One that needs an admin starts at "waiting for approval" and is approved before it is sent. It can also be cancelled, not sent, fail, or be settled against a debt of the store. An amount above the limit needs an admin with a special permission.

## What talks to it

- The admin panel, under **Accounting**, with [these endpoints](/api/reference/commission-payouts/admin/), and the seller panel, under [**Earnings**](/api/reference/commission-payouts/seller/).
- `ordering` tells it about delivered orders and refunds. `payments` tells it about transfers and disputes.
- `reporting` reads its ledger for the numbers.

## Example

A seller order has GST-free goods for $100.00, and the commission is 10%. The ledger gets a sale of $100.00 and a commission of −$10.00. If tax is added on the commission, there is a row of −$1.00. The store is owed $89.00. A week later one unit for $20.00 is refunded: −$20.00, and +$2.00 commission and +$0.20 tax come back. The new balance is $71.20.

Commission is counted on the price without the tax of the goods. For taxable goods of $100.00 it would be 10% of $90.91.

## When you change it

- The security tester reviews it, and the database designer reviews the tables.
- The rate is frozen on the order when it is placed. A new rate never touches an old order.
- A store hears about a higher commission before it starts. The notice time is a law rule.
- Every run that pays locks the store's row first, so two runs never pay the same order.
- Live payouts to stores are not open yet. Do not remove that stop in a side change.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A store is not paid | **Accounting › Held money** gives the reason for each amount |
| A money check has a difference | **Accounting › Money checks**. Find the cause first, then close it with a note |
| The balance is below zero | A refund came after the payout. The next sales make it good |
