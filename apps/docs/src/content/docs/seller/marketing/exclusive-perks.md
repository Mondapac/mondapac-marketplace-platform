---
title: Exclusive perks
description: Give a discount or cashback to customers who joined through your invite link.
reviewed: 2026-12-30
covers:
  - seller:/exclusive-perks
sources:
  - apps/seller/messages/en.json#customers.perks
  - apps/seller/src/customers/**
offByDefault:
  switch: Promotion rules, and the customer wallet for cashback
  where: Admin panel, Settings, Promotion rules. Cashback also needs the Wallet to be active.
  before:
    - Store credit at checkout stays off until wallet.spendAtCheckout is approved for the Market.
---

Exclusive customers are the people who joined Mondapac through [your invite link](/seller/marketing/invite-customers/). On this page you give them a reason to stay with your store.

- <i class="i-star"></i> **Where:** in the menu, under **Marketing**, select **Exclusive perks**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role gives access to promotions.

![The Exclusive perks page. An active discount for exclusive customers, and the button to create cashback](../../../../assets/seller/exclusive-perks.webp)

## The three perks

| Perk                                                             | Who pays for it     | What it does                                                                 |
| ---------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------- |
| <i class="i-tag"></i> **Discount for exclusive customers**       | You                 | They pay less on your products at checkout                                   |
| <i class="i-wallet"></i> **Cashback for exclusive customers**    | You                 | They get store credit after each delivered order                             |
| <i class="i-receipt"></i> **Special commission rate**            | Mondapac            | You pay a lower commission on their orders for a time. It is applied for you. Where a category has a different commission, it is lower there too |

## Give a discount

1. Select **Create exclusive discount…**.
2. Type a name and the percentage or the amount.
3. Choose the last day, or leave it empty for no end.
4. Select **Create discount**.

You can edit, pause and resume it only here, not on the page [Discounts](/seller/marketing/discounts/).

## Give cashback

1. Select **Create exclusive cashback…**.
2. Type the percentage. Your market sets the lowest and the highest.
3. Type **Most credited per order**, so one very large order does not cost you too much.
4. Select **Create cashback**.

The customer gets the credit after the order is delivered. It is paid from your payout. The customer can spend it at any store on Mondapac, not only at yours.

## Example: which one is better?

Karim's exclusive customers spend about $50.00 for each order.

- <i class="i-tag"></i> With a **discount of 5%** they pay $47.50 now. Karim gives $2.50.
- <i class="i-wallet"></i> With **cashback of 5%** they pay $50.00 and get $2.50 of credit after delivery. Karim gives the same $2.50, but only for orders that are really delivered.

He chooses the discount, because he wants the money he gives to be spent in his own store.

## If something goes wrong

| You see                                                               | Why                                          | What to do                                                       |
| --------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------- |
| "This discount is waiting for review by Mondapac before it applies."  | Your store is new, or the discount is high   | Wait for the answer                                              |
| "Cashback needs the customer wallet, which is off in your Market."    | Customers cannot hold store credit yet       | Use a discount instead                                           |
| "Mondapac paused this discount."                                      | We found a problem with it                   | Contact Mondapac. Only Mondapac can resume it                    |
| "No orders from exclusive customers yet."                             | Nobody who joined through your link has ordered | Share [your link](/seller/marketing/invite-customers/) again  |
