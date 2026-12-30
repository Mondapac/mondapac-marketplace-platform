---
title: Sellers without a payout account
description: Remind sellers who have paid orders and no payout account, stop their sales after 30 days, and review the case after 60 days.
reviewed: 2026-12-30
sources:
  - apps/admin/messages/en.json#sellers.payout-account-case
  - apps/admin/src/sellers/payout-account-case-card.tsx
  - apps/api/src/modules/sellers/domain/payout-account-case.ts
offByDefault:
  switch: The rule Sellers without a payout account
  where: "Settings, Rules, under Law & tax. The starting value is Do nothing"
  before:
    - Real emails are switched on, because only a seller who got the first email is ever stopped
    - The sentence "The stop of sales after 30 days and the review after 60 days are not in use yet" is out of section 3 of the Seller terms, when you choose to stop sales
    - Somebody looks at Held money every week, because a payout hold of a review ends only by hand
---

A seller can sell before its payout account is ready, but we cannot pay it. The Seller terms say what happens then: after 30 days new sales stop, and after 60 days a person reviews the case. This rule does it for you.

- <i class="i-layout"></i> **Where:** the choice is in **Settings**, **Rules**, in the row **Sellers without a payout account**. The state of one seller is in **Sellers**: select the seller, open **Business details** and go to **Payout account**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators change the rule, with a two-step code. Roles that can see sellers read the state. To review a case, the role also needs `commission-payouts.settlement.view` to open **Held money** and `commission-payouts.payout-hold.release` to release the hold.

## The three choices

| Choice | What sellers get | What stops |
| --- | --- | --- |
| **Do nothing** (the starting value) | Nothing | Nothing |
| **Remind sellers** | An email and a notice in the seller panel, then one reminder | Nothing |
| **Remind sellers, then stop their sales** | The same, one more email when sales stop, and one when the review starts | After the days, buyers cannot buy from the seller. Later its payouts are held for a review |

| Value | At the start | What it means |
| --- | --- | --- |
| **Days until sales stop** | 30 | Full days after the first paid order, in the seller's own time zone. From 30 to 88 |
| **Reminder before the end** | 7 | The reminder goes out this many days before the last day ends |
| **Days until the review** | 60 | Counted from the same day. From 60 to 89, and more than the days until sales stop |

## What happens

1. An approved seller gets its first paid order and has no payout account that Stripe has approved. Within about 15 minutes the owner of the store gets an email with the last day, and the seller panel shows a notice.
2. Seven days before the last day ends, a reminder goes out.
3. When the last day is over, buyers cannot buy from the seller. The owner gets an email.
4. On the day of the review the owner gets one more email. A hold with the reason **Admin review** stops the payouts of the whole seller, and it appears in [Held money](/admin/accounting/held-money/). Now it is your turn.

An order that was cancelled before the first email does not count as the first paid order. If it is cancelled later, the last day in the email stays. At most 500 emails go out in each quarter of an hour.

If you switch the rule on later, or a seller loses an account that worked, the days do not start in the past. The seller gets all its days from the day it is found. If the day of its review would then be 90 days or more after the first paid order, there is no review and no hold, because the Seller terms promise to pay from day 90. The stop of sales stays.

## When nothing stops

- <i class="i-clock"></i> **Stripe is checking.** The seller has given everything and waits for Stripe. Sales go on, also after the last day. If Stripe then asks for more, the sales stop again and the owner gets an email.
- <i class="i-mail"></i> **The owner was not told.** If the first email could not go out, for example because the store has no owner or the address refuses our mail, nothing stops. After a week the seller is asked again, with all its days.
- <i class="i-wallet"></i> **The bank account was changed.** An approved account counts as ready, also in the waiting time after a change of bank account.

## What the stop means

- <i class="i-store"></i> **Stops:** finding the seller's products, adding them to a cart, and checkout.
- <i class="i-clipboard"></i> **Goes on:** the orders the seller already has, its new products and their review.

Buyers never see the reason. The sales start again by themselves, within about 15 minutes after the account is ready.

## Review a case

1. Open the seller, then **Business details** and **Payout account**. Select **Open Held money**.
2. Find out why the account is missing. You can look at the state on Stripe and send a reminder, see [Held money](/admin/accounting/held-money/).
3. When you are done, release the hold in **Held money** and choose the reason **Review complete**.

:::caution[The hold does not end by itself]
The hold stays when the seller finishes the account, and also after 90 days. The Seller terms promise that from day 90 we pay as soon as the account is ready. So finish the review before that day and release the hold.

The system places the reason **Admin review** for other checks too, for example after a transfer that needs a look. Before you release a hold, compare its date with **In review since** on the seller's page. Without an account nothing is paid out, also after the release.
:::

## See where a seller stands

| **Payout account** says | What it means |
| --- | --- |
| **Nothing asked** | The seller has an account or no paid order yet, or the rule is off. A payout hold from an earlier review can still be there: look in **Held money** |
| **Waiting for the seller** | The seller was asked. You see the last day, and whether sales stop after it |
| **Stripe is checking** | The seller gave its details. Sales go on, and no new review starts |
| **Sales stopped** | The days are over. You also see since when the case is in review |

## Turn it off again

Choose **Do nothing** or **Remind sellers** in the rule and let it start at once. Buying opens again for the sellers who were stopped. A payout hold that was already placed stays until you release it.

## Example

Noor Grocers gets its first paid order on 1 March and has no payout account. The last day is 31 March, and the reminder goes out on 25 March. The owner does nothing, so from 1 April buyers cannot buy from the store. On 5 April the owner finishes the account and Stripe approves it. About 15 minutes later the store sells again, and its money goes out with the next payout.
