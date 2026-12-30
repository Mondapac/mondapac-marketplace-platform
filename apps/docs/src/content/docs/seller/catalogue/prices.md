---
title: Prices
description: Set your price, see what you receive, and run a special price.
reviewed: 2026-12-30
covers:
  - seller:/offers/[offerId]/prices
sources:
  - apps/seller/messages/en.json#price
  - apps/seller/messages/en.json#catalog.size-details
  - apps/seller/src/catalog/variants-table.tsx
---

Every size of an offer has its own price. Customers pay this price, and nothing is added at checkout but delivery. If you are registered for GST, the price includes any GST due on it. You decide it, and you can change it whenever you like.

- <i class="i-tag"></i> **Where:** open an offer and go to **Sizes, prices and stock**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them change prices. If your store asks for a code for price changes, you also need two-step verification. See [Your profile, security and sessions](/seller/settings/profile-and-security/).

## Set or change a price

1. Open the offer and find the size.
2. Type the new price in **Your price**.
3. Look at **You receive (est.)**. It is what stays for you after the commission.
4. Select **Save changes**. If you are asked, enter the 6-digit code from your authenticator app.

The new price is on sale at once, except when it is a large change. Then it says **Waiting for review**, and customers pay the old price until we approve the new one. This protects you from a typing mistake such as $1.20 instead of $12.00.

Orders that are already paid keep their price.

![The details of one size, on the tab Price. What the customer pays, the commission and what the store receives, and below them a special price that is running](../../../../assets/seller/prices.webp)

## See what you receive

Open **Details** beside a size. The tab **Price** shows:

- <i class="i-wallet"></i> **Customer pays:** the price, or the special price while it runs.
- <i class="i-receipt"></i> **Commission:** the most that Mondapac can keep of this sale. It depends on the category of the product.
- <i class="i-receipt"></i> **GST on commission:** off by default. You see this line only once Mondapac adds GST to its commission. See [Earnings](/seller/accounting/earnings/).
- <i class="i-check"></i> **You receive (est.):** what is left for you. The final amount is on your payout statement.

If other businesses sell the same size, you may also see the **Typical price**. It is only information. You can save a price above or below it.

## Record your cost

Open **Details**, select the tab **Cost** and type what one unit costs you, GST included. The page then shows your **Estimated profit**. Costs are private: only people in your store with access to costs see them, and customers never do.

## Run a special price

A special price is a lower price for a limited time.

1. Open **Details** beside the size and go to **Special price**.
2. Select **Set a special price** and type the amount. It must be lower than the regular price.
3. Choose when it ends. Leave **Starts** empty to start it now.
4. Save your changes.

When the time ends, the regular price comes back by itself. To stop it earlier, select **End special price**. A special price far below the regular one waits for our review before it starts.

For a discount on many products, or a code for your customers, use [Discounts](/seller/marketing/discounts/).

## Change many prices at once

- <i class="i-list-checks"></i> **All sizes of one offer:** tick the sizes, open **Bulk actions**, and select **Set price** or **Increase by %**. This only fills in the cells. Nothing changes until you save.
- <i class="i-tag"></i> **Many offers:** see [Edit many offers](/seller/catalogue/edit-many-offers/).

## Example: a weekend special

Yusuf sells rice at $24.90 and wants to sell more this weekend.

1. He opens **Details** and types a special price of $21.90, ending on Sunday at 23:59.
2. The page shows that he receives about $19.71 instead of $22.41 for each bag at a commission of 10%.
3. His cost is $16.00, so he still earns on each bag. He saves.
4. On Monday the price is $24.90 again. Yusuf has done nothing.

## If something goes wrong

| You see                                                       | Why                                                 | What to do                                                                     |
| ------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------ |
| "A raise to … is waiting for review."                         | The change is large                                 | Wait for our answer. The current price stays until then                        |
| "Set up two-step verification first"                          | Your account has no second step yet                 | Select **Go to Security** and set it up, then save the price again             |
| "Your price is higher than the typical price."                | Others sell this size for less                      | Nothing is wrong. You can still save it                                        |
| "Nothing was saved. The confirmation was cancelled."          | You closed the window that asks for the code        | Save again and enter the code                                                  |
| "Your cost is more than you receive at this price."           | You would lose money on each sale                   | Raise the price, or check that the cost is for one unit                        |
