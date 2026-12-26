---
title: Marketing
description: See what discounts cost, what brought new buyers and orders, and how coupons, referrals and the points program do.
reviewed: 2026-12-26
covers:
  - admin:/analytics/marketing
sources:
  - apps/admin/messages/en.json#analytics.marketing
  - apps/admin/messages/en.json#dashboard.kpis.discounts
  - apps/admin/src/analytics/marketing.tsx
  - apps/admin/src/analytics/points-program.tsx
  - apps/api/src/modules/reporting/domain/points-program.ts
---

The **Marketing** page under **Analytics** shows what offers cost and what they brought. It shows counts and sums, never a buyer.

- <i class="i-chart"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Marketing**.
- <i class="i-users"></i> **Who can use it:** admins who may see sales figures and manage promotions. Some cards need one more permission, named below. A link shows only when you may open its page.

## The cards

| Card                                                   | What it shows                                                                                | Also needs permission to see |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---------------------------- |
| **Marketing cost**                                     | What discounts and rewards cost, and whether Mondapac or sellers paid                        |                              |
| **New buyers**                                         | First orders, and how many of an earlier group bought again within 30 days                   |                              |
| **Sales by campaign link**                             | Orders that a campaign link, a partner code or a friend's invite brought, each counted once  | Campaigns                    |
| **Running discounts and campaigns**                    | Up to five discounts a buyer can get now, by sales, with their budget and end                |                              |
| **Coupons**                                            | How often codes and personal coupons were used, what they took off, and what is ready to use |                              |
| **Referrals**                                          | Friends invited by buyers, and shops referred by sellers                                     | Each referral program        |
| The points program, under the name you gave the points | Points given and used, and what is owed to customers                                         | The points program           |

A card counts the period you choose at the top. Figures under **Now**, and discounts that run now, are as of today, whatever the period. Select the **?** beside a card's title to read what each number counts.

## Read the points program card

:::note[Off by default]
The points program is built but switched off, so this card does not show. If the program ran and was switched off, the card stays with the figures from before and says so.
:::

1. Look at **Given** and **Used**. Both count the period. Points used can come from an earlier month, so **Used** can be more than **Given**.
2. Under **Now**, read the points that are not used yet. The money below is what they are worth at the best reward in force. It is the same amount as **Owed to customers** in the report.
3. Look at the label beside the money. It says whether the amount is under the warning level or has reached it. There is no label while nobody has set a level, or while points have no price.
4. Select **Open the points report** to see how the amount is made up, or to set the warning level.

| Row                    | Meaning                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Waiting points**     | From orders that can still be returned, so they are not owed yet and not in the points above                                       |
| **End within 30 days** | Points their owners lose soon if they buy nothing. The row is absent while no points end                                           |
| **Members by level**   | Customers with a points account, by their level in the buyers' club. Without permission to see club members you see only the total |

For example, 96,200 points were given in the period and 42,000 were used, which is 43.7% of those given. Customers hold 318,400 points. At 100 points for $1.00, about $3,184.00 is owed to them.

## Why a number is missing

| What you see                                                 | Why                                                                                                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Not enough data yet**                                      | It is about fewer than 5 orders, buyers or members. Hiding it protects them. A figure is also hidden when the rest would tell about so few. The whole points card waits until the program has 5 members |
| **No reward in force gives money, so points have no price.** | Every reward that is on is a free delivery or a club plan, so points cannot be counted in money                                          |
| **Members** without levels                                   | You may not see club members, the club is off, nobody has a level, or there are more than 20,000 members                                 |
| A card is not there                                          | You do not have its permission, or it is about something that is switched off and has nothing to show                                    |
| **Try again** in one card                                    | Only that card could not be read. The others are right                                                                                   |
