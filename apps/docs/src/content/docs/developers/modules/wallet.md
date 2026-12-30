---
title: wallet
description: Store credit of buyers, kept as proper books.
reviewed: 2026-12-30
covers:
  - module:wallet
sources:
  - apps/api/src/modules/wallet/domain/lots.ts
  - apps/api/src/modules/wallet/domain/wallet-status.ts
  - apps/api/src/modules/wallet/contracts/wallet.facade.ts
offByDefault:
  switch: Paying with store credit at checkout
  where: wallet.spendAtCheckout.enabled in config/markets/AU.json
  before:
    - The wallet itself is active under Settings, Customer wallet
    - The email to a buyer whose credit is taken back is written and approved
---

`wallet` keeps store credit: money that a buyer can spend here but that is not on a card. It comes, for example, from an apology or a reward. A buyer cannot buy it, and cannot take it out as money.

## Main ideas

- <i class="i-list-checks"></i> **Journal.** One fact, with at least two rows that add up to zero. What a buyer gets is what an account of Mondapac gives.
- <i class="i-tag"></i> **Lot.** One piece of credit. A gift has an end date. Credit from a refund has none. The one that ends first is spent first.
- <i class="i-lock"></i> **Hold.** Credit set aside for an order that is not paid yet.
- <i class="i-sliders"></i> **Switch.** Off, active, paused or frozen. An admin sets it. After the first journal it cannot go back to off, because there are books to keep.

## What talks to it

- The buyer sees the balance in [the account](/api/reference/wallet/site/). The admin panel gives and takes back credit, under [**Store credit**](/api/reference/wallet/admin/).
- `ordering` holds, takes and gives back. `promotions` and `loyalty` put rewards in.

## Work in the background

Credit that is past its date is ended. Once a day the balances are compared with the journals. If one differs, an alert opens, because that must never happen.

## Example

A buyer has $5.00 until March and $10.00 until June. An order of $12.00 holds $5.00 of the first lot and $7.00 of the second. The buyer cancels, and exactly these two parts come back, each with its old date. If March is over by then, the $5.00 is gone.

## When you change it

- Every call has a key. The same key with the same request gives the same answer. With another request it is refused.
- Never change a balance without a journal. It is a copy for speed, and the database checks the sum.
- Large gifts need a second admin. The limit is a setting with a date.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A buyer cannot use the credit | Spending at checkout is off by default, or the wallet is paused |
| Credit does not come back after a cancellation | Its end date |
| The alert "books do not match" | Stop. Pause the wallet and find the cause before anything else |
