---
title: returns
description: An empty module, kept for goods that are sent back.
reviewed: 2026-12-30
covers:
  - module:returns
sources:
  - apps/api/src/modules/returns/index.ts
---

This module is **empty**. It has no table, no endpoint and no rule.

## Where the work is today

Money back lives in [ordering](/developers/modules/ordering/). An admin refunds units of an order, and a store can mark units as not available. Both make a refund with lines. The money goes back through `payments`, and the seller's part is taken back in `commission-payouts`.

What does not exist is a **return**: the buyer asks to send goods back, the store agrees, the parcel arrives and somebody checks it.

## Example

A buyer writes that a jar was broken. An admin opens the order, presses **Refund**, picks one jar and the reason. Nothing is sent back. This needs no `returns` module.

## If you build it

1. Read `docs/modules/README.md` for the state of the plan, and ask for a decision of the owner first.
2. Keep the split: `returns` owns the request and the parcel. `ordering` stays the only one that makes a refund.
3. Remove the sentence "Empty today" in `apps/docs/scripts/lib/architecture.mjs`, and write this page again.

Do not put a table or a rule here only because it is about refunds.
