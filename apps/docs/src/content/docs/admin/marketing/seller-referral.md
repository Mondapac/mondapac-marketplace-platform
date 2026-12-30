---
title: Seller referral
description: Set what a shop gets for inviting another shop, and decide on referrals that need a person.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - admin:/seller-referral
offByDefault:
  switch: Seller referral
  where: marketing.sellerReferral in config/markets/AU.json; rewards also need the tax adviser's answer on commission (Settings > Adviser answers)
  before:
    - The tax adviser's answer on commission is recorded
    - The terms are published on this page
sources:
  - apps/admin/messages/en.json#seller-referral
  - apps/admin/src/seller-referral/terms-view.tsx
  - apps/admin/src/seller-referral/referral-panel.tsx
  - apps/api/src/modules/marketing/domain/seller-referral.ts
---

A shop that sells on Mondapac can invite another shop with a code. When the new shop reaches the sales goal you set, both get a reward. The reward is a lower commission for some months, an amount off commission, or both.

- <i class="i-tag"></i> **Where:** in the menu of the admin panel, open **Marketing**, then **Seller referral**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `marketing.seller-referral.view`. To publish terms and decide on referrals, it needs `marketing.seller-referral.manage`.

The page has three tabs: **Rewards**, **Referrals** and **Needs review**.

![The Rewards tab: the switch New invites, and what the inviting shop and the new shop get](../../../../assets/admin/rest/seller-referral.webp)

## Publish the terms

1. Open **Rewards**. For **The shop that invites** and **The new shop**, turn on **Lower commission for a period**, **Amount off commission** or both.
2. For a lower commission, enter the rate, the months and **Most it can save**. Without that limit, nobody can say what a big shop will cost.
3. Choose when the new shop's lower commission starts: **When the goal is reached**, or **When the shop is approved**. In the second case the shop keeps it even if it misses the goal.
4. Under **Goal and limit**, set the sales the new shop must reach, the days it has, and how many rewards one inviting shop can get in a year.
5. Read the **Cost check**. It sets the most a referral can cost beside what a shop leaves Mondapac at the goal. It warns, but does not stop you.
6. Turn on **New invites**, select **Publish** and enter your two-step code.

Each publishing makes a new version. A shop keeps the version of the day it joined. When you publish with **New invites** off, no new shop can join, but shops that already joined go on.

## What happens to a referral

| Status | Meaning |
| --- | --- |
| **Shop not approved yet** | The new shop signed up with a code, and its application is open |
| **Selling to the goal** | The shop sells. Only delivered orders that can no longer be returned count |
| **Needs review** | The goal is reached, but a person has to decide |
| **Goal reached** | The rewards are given or on their way |
| **Goal missed** | The time ended before the goal |
| **Closed** | The referral ended without rewards, or its rewards were taken back |

When the goal is reached, the platform compares the two shops. The same business or the same bank account closes the referral. If something could not be compared, or the two may have one owner, it goes to **Needs review**.

## Decide on a referral

1. Open **Needs review** and select **Review** in the row.
2. Read **Why it waits** and the sales so far.
3. Select **Approve…**, or **Close…** and choose a reason.

After **Approve…** the platform compares the shops once more, usually within an hour. If it finds nothing new, the rewards are given. **Close…** cannot be undone. A reward that was already given ends at once. What earlier orders used stays.

## Example

The terms are: $2,000 of sales in 90 days, then 3 months at a lower commission for both shops, saving up to $150 each. A bakery invites a butcher. The butcher is approved on 1 March and has $2,040 of delivered sales by 20 April that can no longer be returned. The platform finds two different businesses and bank accounts, so both shops get the lower commission without a review.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Seller referral is off in this market, so nothing can be published." | The feature is off | You can still see and close referrals |
| "We are waiting for a tax ruling. No reward is given until then." | The tax adviser's answer is not recorded | Nothing. Rewards wait until the answer is recorded |
| "The last comparison is more than a day old" | The hourly comparison did not run | Come back after the next one |
| **New shop is not selling** | The new shop is paused or closed | Nothing. When it sells again, this doubt goes away |
