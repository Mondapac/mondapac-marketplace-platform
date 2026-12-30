---
title: Held prices
description: Decide on price changes that were stopped because they moved too far.
reviewed: 2026-12-30
sidebar:
  order: 7
covers:
  - admin:/price-holds
sources:
  - apps/admin/messages/en.json#pricing.holds
---

A seller types $2 instead of $20, and buyers empty the shelf. To prevent this, the platform holds a price change that moves more than the Market allows. The old price stays until an admin decides.

- <i class="i-clock"></i> **Where:** in the menu, under **Inbox**, select **Pricing**. The page is called **Held prices**.
- <i class="i-users"></i> **Who can use it:** admins who can see held prices. To decide, your role needs the right to decide on them.

![Held prices: the product, the store, the price now, the price asked for and the change](../../../../assets/admin/daily/held-prices.webp)

## Decide

1. Read the row: the store, the new price (**Held price**), the price it is **Compared with**, and whether it is an **Increase** or a **Decrease**. A **Special price** also has a first and a last day.
2. Ask yourself whether the price is possible. If you are not sure, open the **⋯** menu, select **Open store** and call the seller.
3. In the **⋯** menu, select **Approve…** or **Reject…**.
4. To reject, choose a reason, for example **Price not plausible** or **Entered in error**. You can add a note.

- <i class="i-check"></i> **Approve price:** the new price counts at once for buyers. A special price counts from its first to its last day.
- <i class="i-ban"></i> **Reject price:** the price before it stays. The seller reads your reason and your note.

An order that was already placed never changes its price.

## Example

"Saffron, 1 g" goes from $12.90 to $129.00. The row says **Increase**. A dot in the wrong place is likely, so you reject it with **Entered in error** and write "Did you mean $12.90? Please send the price again." The product stays on sale for $12.90.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "You submitted this price, so someone else must decide it." | You entered it for the seller | Ask another admin |
| "This price is no longer waiting for a decision." | It was decided, or the seller sent another price | Reload the list |
| "The amount is outside the Market limits. Reject this price instead." | The price is above or below what the Market allows | Reject it and tell the seller |
| "Enter a full record ID or Offer ID." | The search finds only whole IDs, not names | Use the tabs and **Filter** |
