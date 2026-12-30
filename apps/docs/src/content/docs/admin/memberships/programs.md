---
title: Programs
description: See the buyer club and the seller plans side by side, add a program, and turn one on or off.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/memberships/programs
  - admin:/memberships/programs/[programId]
sources:
  - apps/admin/messages/en.json#memberships
  - apps/admin/src/memberships/builder/**
---

A program is a set of plans for buyers or for sellers. The buyer club holds levels such as Bronze, Silver and Gold. The seller program holds the plans Starter, Pro and Business. Here you see all plans of a program side by side.

- <i class="i-star"></i> **Where:** in the menu of the admin panel, open **Memberships**, then **Programs**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what).

![One program with its plans side by side: what it takes to enter each one, and what it gives](../../../../assets/admin/rest/program.webp)

The buyer club comes ready as drafts, and it is off. The buyer club changes nothing on the site until you publish its levels and turn the program on.

## Read a program

Open a program from the list. Each plan has its own column:

- **To enter** says how a member gets the plan.
- The rows under it are the benefits.
- **Edit** opens one part of the plan. What you save here is the draft of that plan, the same draft as on [the plan's own page](/admin/memberships/plan/).

The second tab lists what can be bought: **Passes** for buyers, **Fees** for sellers. Selling plans is not available yet, so a price can stand in a draft, but a plan with a price cannot go live.

## Add a program

1. Select **New program**.
2. Enter a **Name** and a **Key**. The key names the program in the system and cannot be changed later.
3. Under **For**, choose buyers or sellers.
4. Under **Start from**, choose **Empty** or a copy of another program.
5. Select **Create program**.

A new program is off and has no members. Then use **Add level** or **Add plan** to give it plans.

## Turn a program on

First publish the plans. Then:

1. Open the program and turn on **Program is on**.
2. Read the window. If something stops the program, it names the plan and the reason.
3. Write a reason, select **Turn on** and enter your two-step code.

From that moment the members get what the live versions give. A second person looks at the change afterwards.

Turning a program off also needs a reason and your code. Then nobody new gets a plan. Members keep what they have to the end of their period.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Look at programs, plans and the library | `memberships.plan.view` |
| Make programs and edit drafts | `memberships.plan.draft` |
| Publish a plan, turn a program on or off, change a seller's plan | `memberships.plan.manage`, and a two-step code |

## Example

Nadia prepares the buyer club for August. She opens the program, selects **Edit** under Silver, and changes the way in to 4 orders in 90 days. She does the same for Gold. Omid, who may publish, reads the drafts, publishes the three levels, and turns the program on. The next day the page [Members](/admin/memberships/members/) shows the first customers on Silver.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Silver has a benefit that is not available yet." | The plan holds a part that is planned but does not work | Take the part out of the plan and publish it again |
| "No default plan is live, so a member could be on no plan." | The plan for everyone else is only a draft | Publish the default plan first |
| "Gold has a benefit Mondapac pays for. It waits for the tax ruling." | The tax adviser's answer is not recorded | See [Adviser answers](/admin/settings/adviser-answers/) |
| "This key is already used. Choose another." | Another program has this key | Enter another key |
| **View only** | Your role may look but not edit | Ask an admin who gives out roles |
