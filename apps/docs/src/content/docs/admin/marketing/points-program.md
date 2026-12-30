---
title: Points program
description: Set the points buyers earn and the rewards they get, publish a new version, and change the limits of the program.
reviewed: 2026-12-27
covers:
  - admin:/points-program
offByDefault:
  switch: The points program for buyers
  where: loyalty.enabled in config/markets/AU.json; it also needs the tax adviser's answer on gifts and credit (Settings > Adviser answers)
  before:
    - The tax adviser's answer on gifts and credit is recorded
    - The points have a name, and the rates and rewards are published
sources:
  - apps/admin/messages/en.json#points-program
  - apps/admin/messages/en.json#limits
  - apps/admin/src/points-program/points-view.tsx
  - apps/admin/src/points-program/program-limits.tsx
  - apps/admin/src/limits/use-limits.tsx
  - apps/api/src/modules/loyalty/domain/points-limits.ts
  - apps/api/src/platform/dated-limits/limit.ts
---

Buyers earn points with their orders and turn them into rewards. On this page you set how many points they earn, what they get for them, and how far the program may go. While the program is off you can already prepare and publish everything.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Marketing**, then **Points program**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what).

The buyers who have points and what Mondapac owes them are on [Members and report](/admin/marketing/points-members-and-report/). The price shops pay is on [Extra points from shops](/admin/marketing/extra-points-from-shops/).

## Publish the program

1. Select **Set the name** and give the points a name. Buyers see it everywhere.
2. In the tab **Earning**, enter the points for purchases by plan and order amount. You can also turn on **Other ways to earn** and set **How long points last**.
3. In the tab **Rewards**, select **Add a reward**: a coupon, a free delivery, store credit or months of a plan.
4. Read **Cost check**. It shows the most that the points give back of a purchase.
5. Select **Review and publish**, choose when it starts and enter your two-step code.

A better change can start at once. A change that takes something away from buyers starts later, after the days of notice, and buyers with points get an email first. One change waits at a time. Select **Cancel this change** to take it back. **History** shows every version.

## Change a limit

**Limits of the points program** is the table at the end of the page. It holds how far a program may go when it is published, and how many points an admin may give or take by hand.

1. Select **Change** in the row.
2. Enter the new value and a reason of at least 10 characters.
3. Confirm and enter your two-step code.

### Rewards

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Highest money value of one reward** | $20 | $1 to $100 | Higher: 72 hours later. Lower: at once |
| **Largest share of a purchase points can give back** | 10% | 1% to 30% | Higher: 72 hours later. Lower: at once |
| **Fewest points for a free delivery** | 300 | 100 to 10,000 | Lower: 72 hours later. Higher: at once |
| **Fewest points for one month of a plan** | 300 | 100 to 10,000 | Lower: 72 hours later. Higher: at once |

These four are checked when a version is published. The program that is running does not change. If a running reward is outside a new limit, the next version needs another value for it.

### Points given or taken by hand

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Points by hand for one buyer a month** | 2,000 | 1 to 20,000 | Higher: 72 hours after a second admin approves it. Lower: at once |
| **Points by hand from one admin a month** | 20,000 | 1 to 200,000 | Higher: 72 hours after a second admin approves it. Lower: at once |
| **Most points in one correction** | 50,000 | 1 to 200,000 | Higher: 72 hours after a second admin approves it. Lower: at once |

A correction above one of the first two waits for a second admin in **System requests**. Nobody can go above the third. A lower value also counts for a correction that still waits: above the new third limit it cannot be approved any more.

## Approve or cancel a change of a limit

A higher limit for points by hand needs a second Platform Administrator. The row shows **Needs a second admin**. The platform sends no message about it, so tell the other admin.

1. The other admin opens this page and selects **View** in the row.
2. They check the value and the reason, select **Approve** and enter their own two-step code. The limit starts 72 hours later.

An admin counts as a second one 3 days after getting the role, and only with two-step codes switched on.

To cancel, select **View**, then **Cancel this change**, write a reason and enter a code. This works until one minute before the start. **View history** shows the latest 100 changes.

## Who can do what

| To do this | The role needs |
| --- | --- |
| See the program, the limits and their history | `loyalty.program.view` |
| Publish the program, and change, approve and cancel limits | `loyalty.program.publish`, which only Platform Administrators have |
| Give or take points by hand | `loyalty.points.correct` |

## Example

A free delivery costs Mondapac more than before. Sara selects **Change** in the row **Fewest points for a free delivery**, writes 500 and "Courier prices went up in January", and confirms. It starts at once. Buyers can still get the running reward for 400 points. When Sara publishes the next version, the page asks for 500 points or more.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "We are waiting for a tax ruling, so buyers earn nothing yet." | The tax adviser's answer is not recorded | Prepare the program. It starts by itself after the answer, when the program is on |
| "Give the points a name first." | Nothing is published without a name | Select **Set the name** |
| "Check the marked fields." | A value is missing or outside a limit | Correct the marked field, or change the limit |
| "You asked for this change, so another Platform Administrator has to approve it." | Nobody approves their own request | Ask another Platform Administrator |
| "The lowest value must stay below the highest value" | The month of one buyer would pass the month of one admin or the most in one correction | Choose another value, or raise the other limit first |
| "The limits and times could not be loaded." | The values could not be read. The page never shows a guess | Select **Load again** |
