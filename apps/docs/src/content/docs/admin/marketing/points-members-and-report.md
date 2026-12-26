---
title: Points members and report
description: See each customer's points, correct them, and see how much the platform owes customers in points.
reviewed: 2026-12-26
covers:
  - admin:/points-program/members
  - admin:/points-program/members/[accountId]
  - admin:/points-program/report
sources:
  - apps/admin/messages/en.json#points-program.members
  - apps/admin/messages/en.json#points-program.report
  - apps/admin/src/points-program/members/*
  - apps/admin/src/points-program/report/*
  - apps/api/src/modules/loyalty/domain/corrections.ts
offByDefault:
  switch: Points program
  where: loyalty.enabled in config/markets/AU.json
  before:
    - The tax adviser has answered the question about points
    - The list of things to finish first in docs/modules/loyalty/notes.md is done
---

Customers earn points when they buy and use them for rewards. These pages show who has points, let you put a mistake right, and show what the platform owes.

- <i class="i-layout"></i> **Where:** open **Marketing**, then **Points program**, and select **Members** or **Report** at the top.
- <i class="i-users"></i> **Who can use it:** each part has its own permission: seeing members, exporting them, correcting points, and seeing the program with its report. Only an admin who may publish the program can set the warning level.

## Two kinds of points

| Points | Meaning |
| --- | --- |
| **Points to use** | The customer can use them for a reward now |
| **Waiting points** | They come from an order that can still be returned. They become points to use when it no longer can |

**Points to use** can be **below zero**. This happens when a customer used points and the order that gave them was refunded later. New points fill it first.

## Find a member

A customer is a member from the first time their points change. Choose a tab, search by name, email or customer ID, or select **Filter**. If you may not see customers, names are hidden: you see and search by ID.

Select a customer to see each change, what caused it and the balance after it. The same balance is on the customer's page under **Customers**, and as a column **Points** you can add to the list of customers with **Columns**.

To export, tick members, or all that match, then select **Bulk action** and **Export**. It asks for your two-step code and is recorded.

## Correct points

1. Open the member and select **Correct points…**.
2. Choose **Give points** or **Take points** and enter how many.
3. Choose a reason and write a note for the other admins. The customer does not see it. Do not write private details.
4. Select **Give points** or **Take points**, and enter your two-step code.

The balance changes at once. The change stays in the list with your name, the reason and the note. You cannot delete it. If it was wrong, make a second correction the other way.

There is a monthly limit for each customer and for each admin. Over it, the button says **Send for approval**. The correction then waits in **System requests**, and nothing changes until a second admin approves it. After that, the change shows the name of the admin who approved it. Select **Open the request** to see who asked and the note.

For example, an order came two days late and Sara asks for something in return. You give her 150 points with the reason **Service problem**. Her points to use go from 1,250 to 1,400.

## Read the report

- <i class="i-wallet"></i> **Owed to customers** is the points customers can use, and those in rewards that are being made. The money is what they are worth at the best reward in force.
- <i class="i-clock"></i> **Waiting, not owed yet** stands apart, because the orders can still be returned.
- <i class="i-clipboard"></i> **Points by month** shows what customers earned (these points wait at first), what was used, and what admins gave or took, this month and last month.

Customers below zero are shown, but not taken off what is owed to the others.

Under **Warning level**, enter an amount and select **Save level**. Once that much is owed, the program and the report show a warning. It sends no email. Leave it empty for no warning.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "You can't correct your own points." | Ask another admin |
| A request "already waits for a second admin" | Somebody must decide on that request first |
| "This customer has 100 points to use." | You cannot take more than the customer has |
| **No price yet** in the report | No reward that gives money is in force, so points have no value in money |
| There is no **Correct points…** button | You do not have the permission, the program is off, or the customer deleted the account |
