---
title: Earnings
description: Follow your money from the sale to the payout.
reviewed: 2026-12-31
covers:
  - seller:/earnings
  - seller:/earnings/payouts/[payoutId]
sources:
  - apps/seller/messages/en.json#earnings
  - apps/seller/messages/en.json#payouts
  - apps/seller/src/earnings/**
---

**Earnings** shows what you sold, what was taken off, what you will be paid next, and why some money still waits.

- <i class="i-receipt"></i> **Where:** in the menu, under **Accounting**, select **Earnings**.
- <i class="i-users"></i> **Who can use it:** the owner of the store, and members with the role **Bookkeeper** or another role that lets them see earnings.

![The Earnings page. The next payout with the amount on hold, and the totals for sales, commission, refunds and balance](../../../../assets/seller/earnings.webp)

## From the sale to your bank

1. The customer pays. Your sale and the commission are added to the ledger.
2. You send the order, and it is delivered.
3. A **holding period** starts. It leaves time for returns and problems.
4. The money moves to **Ready for payout**.
5. On the next payout day it is sent to your bank account through Stripe.

Mondapac sets the holding period, the payout day and the smallest payout. The page shows the dates that apply to you.

A large payout can come in several transfers, one after the other, with your oldest orders first. Our team checks it once before the first transfer. Each transfer has its own line under **Payout history**.

## What is on the page

- <i class="i-calendar"></i> **Next payout:** the estimated amount and its day. It can change before that day if an order is refunded or disputed.
- <i class="i-clock"></i> **Money on hold:** each order that waits, with the reason and the day from which it is available.
- <i class="i-list-checks"></i> **Payout history:** what was sent and when.
- <i class="i-receipt"></i> **Ledger:** every single movement, the newest first.

## See which orders are in a payout

Under **Payout history**, select the day of a payout. Its page shows the status, what you earned, what was kept against what you owed, and the amount that was sent. Below it is every order in the payout:

| Column                          | What it is                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------- |
| **Sales** and **Delivery**      | The goods, and the delivery fee when it is yours                                 |
| **Commission** and its **rate** | What Mondapac kept, at the rate of the day the customer paid. A later change of your rate does not change it |
| **Refunds**                     | What went back to the customer before this payout, less the commission returned  |
| **Net**                         | What the order added to the payout                                               |

**With other lines** shows the orders that also have a dispute, cashback you gave or tax on the commission. A refund made after the payout is not on this page: it is taken from a later payout. It works the other way too: if you are owed more for an order that is already paid out, for example after a dispute is won back, your next payout adds it and says **Added: we owed you this from earlier payouts**.

Select **Download statement** for one file with every order, the totals and the amount sent. It is a list for your own books, not a tax invoice. When GST is added to the commission, the page also has the button **Tax invoice**: see [Tax invoices for the commission](/seller/accounting/commission-invoices/).

## Read the ledger

| Kind                                    | What it is                                                              | Your balance |
| --------------------------------------- | ----------------------------------------------------------------------- | ------------ |
| **Sale**                                | The goods of a paid order                                               | Goes up      |
| **Shipping** and **Refund of shipping** | The delivery fee, only for an order that Mondapac's courier does not deliver | Up, then down if refunded |
| **Commission** | What Mondapac keeps for the sale | Goes down    |
| **Refund of sale**                      | Money that went back to the customer                                    | Goes down    |
| **Commission returned**                 | The commission of a refunded sale, given back to you                    | Goes up      |
| **Dispute: amount recovered**           | The bank took a payment back                                            | Goes down    |
| **Cashback to exclusive customers**     | Credit that you gave through [Exclusive perks](/seller/marketing/exclusive-perks/) | Goes down |

If refunds are larger than your sales, the balance goes below zero. The page then says **You owe**, and the amount is taken from your next payout.

## Why is my money on hold?

- <i class="i-package"></i> **Not delivered yet:** the holding period starts when the order is delivered.
- <i class="i-clock"></i> **Holding period:** wait until the day that is shown.
- <i class="i-arrow-left"></i> **Refund in progress:** it is held until the refund is finished.
- <i class="i-alert-circle"></i> **Payment disputed:** the customer has questioned the payment with their bank. Select **Contact us** before the time shown, and send anything that can help, such as proof of delivery. If we still wait for your answer, we send a reminder to your notifications.

## When Mondapac changes the commission or your payouts

If a change costs you more, we tell the store owner by email and your team in the panel at least 30 days before it starts. If it is better for you, you see it in <i class="i-bell"></i> **Notifications** on the day it starts. An order always keeps the commission it was placed with. Some categories can have a higher or lower commission than the others. We tell you about a change of a category in the same way, also when you do not sell in it yet. If your store has its own agreed rate, a change of the general rate does not touch it, and we tell you about a change of your own rate in the same way.

The same is true for your payouts: the payout days and time, the smallest payout, how long your money is held, and whether we check each payout. We tell you at least 30 days before you are paid on fewer days, from a higher smallest payout, or after a longer hold. A new holding period is only for orders placed after it starts. Other changes, such as another payout time, you see in **Notifications** when they start.

## Give the numbers to your accountant

Under **Payout history**, tick the payouts, or none for the whole list, then select **Bulk action** and **Export…**. For one payout with all its orders, open it and select **Download statement**. Or invite your accountant to your team with the role **Bookkeeper**. See [Team and roles](/seller/settings/team/).

## Example: one order of $100

| Movement                 | Amount    |
| ------------------------ | --------- |
| Sale                     | $100.00   |
| Commission at 10%        | − $10.00  |
| **Stays for you**        | **$90.00** |

One jar in the order arrived broken, and Mondapac refunds the customer $20.00. The ledger adds a refund of − $20.00 and gives back the commission on it, $2.00. You keep $72.00.

Your own commission is on the page of each offer. It can differ from product to product, because a category can have its own commission. See the next part for GST on it. After an order is ready you cannot refund it yourself: contact Mondapac.

## GST on the commission

This is off by default. It starts on the day Mondapac is registered for GST, and only for orders placed from then on.

GST is then added to the commission, also when your store is not registered for GST. With 15% commission on a sale of $100.00 before GST, the commission is $15.00 and the GST on it is $1.50, so $16.50 is taken. The ledger shows two lines, **Commission** and **GST on commission**. When a customer is refunded, you get back both: **Commission returned** and **GST on commission returned**.

You see it before you sell, too: in **What you receive** on the page of an offer, and in the sample sales of your discounts and of Mondapac's campaigns, as two lines, for example **Commission (15%)** and **GST on commission (10%)**.

## If something goes wrong

| You see                                                             | Why                                                  | What to do                                                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| "Your balance is under the minimum payout"                          | The amount is too small to send                      | Nothing. It moves to the next payout                                               |
| "Your payout account is not ready"                                  | Stripe needs something from you, or the account is closed | Open [Payout account](/seller/accounting/payout-account/)                          |
| "Your payout is waiting for a check by Mondapac."                   | We check the first payout of every store, and large payouts | Wait. We contact you if we need something                                   |
| "You changed your bank account recently."                           | Payouts wait for a time after a change, to protect you | Wait until the day shown. If you did not change it, contact Mondapac at once     |
| "A change of your payout account was reported as not yours. Payouts start again after our team has looked into it." | You, or our support for you, said a change of the payout account was not yours | Wait. We contact you. If it was yours after all, say so under [Payout account](/seller/accounting/payout-account/) |
| "The store owner needs two-step sign-in on before payouts can be sent." | The owner's account is not protected yet         | The owner turns it on under [Security](/seller/settings/profile-and-security/)     |
| "We are checking your business number again before we send your payout." | We have no recent answer from the business register that your ABN is active. This check is off by default: see [Payout account](/seller/accounting/payout-account/) | Check that your ABN is active in the business register. If this takes more than a few days, contact Mondapac |
| "Payouts to stores are not open yet." | Mondapac takes orders, but does not send money to stores yet | Nothing. Your earnings are recorded and are sent on the first payout day after payouts open |
| A payout with the status **Failed**                                 | The bank did not accept it                           | We contact you. Check your bank account on Stripe                                  |
