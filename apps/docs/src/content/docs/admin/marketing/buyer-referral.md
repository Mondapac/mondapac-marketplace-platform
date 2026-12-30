---
title: Buyer referral
description: Set what a buyer and an invited friend get, watch the cost, and decide on referrals that need a person.
reviewed: 2026-12-30
sidebar:
  order: 4
offByDefault:
  switch: Buyer referral
  where: Marketing, Buyer referral, New invites
  before:
    - The tax adviser's answer on gifts and credit is recorded. Until then only a test can be published
    - The rewards and the monthly budget are published
covers:
  - admin:/buyer-referral
sources:
  - apps/admin/messages/en.json#buyer-referral
  - apps/admin/src/referrals/program-view.tsx
  - apps/admin/src/referrals/referral-panel.tsx
  - apps/admin/src/referrals/reopen-dialog.tsx
  - apps/api/src/modules/promotions/domain/referral-terms.ts
---

Buyers can invite friends with a code. When the friend's first order is delivered and can no longer be returned, both get a reward. Here you set the reward, and you decide on the referrals the platform is not sure about.

- <i class="i-tag"></i> **Where:** in the menu of the admin panel, open **Marketing**, then **Buyer referral**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what).

The page has three tabs: **Rewards**, **Referrals** and **Needs review**.

![The Rewards tab: the switch New invites and the reward of each side](../../../../assets/admin/rest/buyer-referral.webp)

## Publish the reward

1. Open **Rewards**. Under **The buyer who invites** and **The friend**, turn on what each one gets: **Store credit**, a **Coupon** or **Points**.
2. Under **Limits and test mode**, set the smallest first order, the days the friend has to place it, how many friends one buyer is rewarded for, and the budget a month.
3. Read the **Cost check**. It shows the most one friend can cost, with the first-order discount, and about how many orders pay that back.
4. Select **Publish changes**, read the window and enter your two-step code. The first time the button says **Publish and turn on**.

Each publishing makes a new version. A friend keeps the rewards and limits of the day they joined. Only the monthly budget counts for everyone at once. **History** shows every version and who published it.

:::note[Test mode]
Until the tax adviser's answer is recorded, only test mode can be published. Rewards are recorded, but nobody gets credit, a coupon or points. Friends who joined in test mode stay a test and get nothing later.
:::

To stop, turn off **New invites** and confirm. Nobody can join with a code from then on. Friends who already joined still get their reward.

## What happens to a referral

| Status | Meaning |
| --- | --- |
| **Waiting for an order** | The friend joined and has not placed a first order |
| **In return period** | The order was placed. The reward waits until it can no longer be returned |
| **Needs review** | A person has to decide |
| **Approved, being paid** | An admin approved it. The platform checks once more and pays |
| **Rewarded** | Both got their reward |
| **Refused** | Nobody gets a reward. An admin can [open it again](#open-a-refused-referral-again) once |
| **Expired** | The friend did not order in time |

If so much of the first order is returned that it is too small, nobody is paid. The friend can place another order in time.

## Decide on a referral

The platform stops a referral when the two buyers look like one household or one person, when something could not be compared, or when the budget is used up.

1. Open **Needs review** and select the row.
2. Read **Why it waits**. Each reason has a line that explains it.
3. If you fixed the cause, for example raised the budget, select **Check again**.
4. Select **Approve…** to pay both, or **Refuse…** and choose a reason.

:::caution[Check before you decide]
Approving pays both rewards after one more check and cannot be undone. Refusing pays nobody. A refused referral can be opened again only once.
:::

Two people at one address can be a real family, so look at the whole row before you refuse. Some reasons, such as one payment card for both, block the approval. Then only **Refuse…** is left. You cannot decide on a referral that includes your own customer account.

## Open a refused referral again

The platform refuses a referral by itself when one payment card paid for both buyers, and an admin can refuse one too. Our terms promise that a person looks at the decision again when the buyer asks. When a buyer writes to support:

1. Open **Referrals**, find the referral and select its row.
2. Select **Open again…**.
3. Choose the reason and enter the support ticket, for example `SUP-1042`. Do not type a name, an email or a card number.
4. Select **Open again** and enter your two-step code.

Nothing is paid yet. The referral goes to **Needs review**, and the platform checks it again. Its row shows when it was opened again, why, the ticket, and what it was refused for. Decide on it as on any other referral.

- **Same payment card** no longer blocks the approval of such a referral. Approve it only when they are two different people, for example a couple who share a card.
- Everything else that blocks an approval still blocks it, such as a returned order or a full limit of friends.
- A referral can be opened again once. If you refuse it after that, the decision is final.
- Some older referrals did not keep their order. They cannot be opened again.

## Who can do what

| To do this | The role needs |
| --- | --- |
| See the program and the referrals | `promotions.referral.view` |
| Publish the reward, and turn invites on or off | `promotions.referral-program.publish` |
| Approve or refuse a referral, or open a refused one again | `promotions.referral.decide` |
| See who the buyers are | `customers.customers.view` |

## Example

Mondapac offers $10 store credit to the buyer and a $10 coupon to the friend, for a first order of $40 or more. Ali invites Mina. Mina's first order is $55. It is delivered, and the time to return it ends. Both use the same delivery address, so the referral goes to **Needs review** with **Same address**. Sara sees two different names and two cards, selects **Approve…**, and both get their $10.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Only test mode can be published until the tax ruling." | The adviser's answer is not recorded | Publish in test mode |
| "First create a promotion with many different codes" | A coupon reward needs a promotion to come from | Make one on [Coupons](/admin/marketing/coupons/) |
| **Reward not available** on a referral | The coupon's promotion ended, is paused or is used up, or the points program is not open | Fix the promotion, then select **Check again** |
| "A newer version is published." | Another admin published meanwhile | Load it again. What you typed is lost |
| **Open again…** is missing | The referral was opened again before, its order was not kept, or your role may not decide | Read the line under the details. If there is no line, ask for the `promotions.referral.decide` permission |
| "You are one of the two buyers." | Nobody decides on their own referral | Ask another admin |
