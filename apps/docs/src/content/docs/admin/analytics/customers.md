---
title: Customers
description: See how shoppers move from a product to an order, and whether the guest sign-up form brings new accounts.
reviewed: 2026-12-26
covers:
  - admin:/analytics/customers
sources:
  - apps/admin/messages/en.json#dashboard.kpis.funnel
  - apps/admin/messages/en.json#dashboard.kpis.carts
  - apps/admin/messages/en.json#dashboard.kpis.reviews
  - apps/admin/messages/en.json#dashboard.kpis.guest-sign-ups
  - apps/admin/src/analytics/customers.tsx
  - apps/admin/src/analytics/guest-sign-ups.tsx
  - apps/api/src/modules/reporting/domain/guest-sign-ups.ts
---

The **Customers** page under **Analytics** shows what shoppers do before they buy, what they say after it, and whether the guest sign-up form helps. It shows counts, never a person.

- <i class="i-users"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Customers**.
- <i class="i-user"></i> **Who can use it:** admins who may see orders or the reviews settings. The guest sign-up card also needs permission to see popups.

## The cards

| Card | What it shows | Which days |
| --- | --- | --- |
| **Shopping funnel** | Signed-in shoppers who viewed a product, added to the cart, checked out and paid | The period you choose |
| **Abandoned carts** | Carts with items that nobody touched for 24 hours or more, and their value | The latest counted day of the period |
| **Reviews** | New reviews, the average rating, and the share of 1 or 2 stars | Always the last 30 days |
| **Guest sign-up form** | Guests who may see the form beside guests who never do | Always 12 full weeks that end about a month ago |

Select the **?** beside a card's title to read what each number counts. When there is too little data, a card says so and shows no zero.

## Read the guest sign-up card

:::note[Off by default]
The guest sign-up form is built but switched off, so this card says **No results yet**. Results appear about 5 weeks after a form goes live.
:::

While a form runs, each guest's browser is put in one of two groups at random. One group may see the form. The other never does. An account counts for its group wherever on the site it was made, so you see what the form adds, not only who used it.

1. Look at **Guests**. Under about 10,000 in each group, the card says **Not clear yet**. Wait.
2. Compare **Made an account** in the two rows. Compare the percentages, because the groups can have different sizes.
3. Read **First order in 30 days** with more care. Its percentage is of guests too, but the numbers are small.
4. Decide yourself. The card never names a winner, and nothing on the site changes because of it.

For example, 2.5% of the guests who may see the form made an account, and 1.9% of the guests who never see it. That is about 6 more accounts for every 1,000 guests. A small difference can still be chance.

## Why a number is missing

| What you see | Why |
| --- | --- |
| **Hidden: too few people** | Fewer than 5 people made an account, ordered, or did not order. Hiding it protects them |
| The last month is not there | Each account gets 30 days for its first order before it is counted |
| The numbers are lower than all new accounts | Guests who logged in here before, or whose browser asks not to be tracked, are in neither group |
