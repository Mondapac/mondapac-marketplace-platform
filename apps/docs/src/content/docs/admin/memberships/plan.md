---
title: Edit and publish a plan
description: Set who gets a plan, what it gives and how long it lasts, then publish it now or later.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - admin:/memberships/programs/[programId]/plans/[planId]
sources:
  - apps/admin/messages/en.json#memberships
  - apps/admin/src/memberships/builder/**
---

Every plan has a page of its own with six tabs. You work on a draft. Members notice nothing until somebody publishes it.

- <i class="i-star"></i> **Where:** open **Memberships**, then **Plans**, and select the plan. You can also open it from its program.
- <i class="i-users"></i> **Who can use it:** to edit the draft, the role needs `memberships.plan.draft`. To publish, it needs `memberships.plan.manage` and a two-step code.

![The Review tab of a plan: its parts on one page and what to check before it goes live](../../../../assets/admin/rest/plan.webp)

## Fill in the draft

1. **Details:** the name and description, in each language, and the colour of the plan on the site. Turn **Show to everyone** off for a plan that only invited people may see.
2. **Audience:** who the plan is for. Without a condition it is for everyone.
3. **Ways in:** how a member gets the plan. For buyers this is **By shopping**, for sellers **By results**. Add conditions, such as spending $300 in 90 days, and choose **All of these** or **Any of these**.
4. **Benefits:** select **Add benefit** and fill in its numbers.
5. **Life cycle:** how long a membership lasts, the extra days after its end, the days of the reminders, and what a member needs **To stay**. Without a condition here, the conditions to enter are checked again at the end.
6. **Review:** all parts on one page. **Check before this plan goes live** lists what is missing, such as a name in one language.

**Save draft** saves all tabs together. A tab with a mistake or with changes that are not saved has a mark.

A part marked **Not available yet** is planned and does nothing today. It may stand in a draft, but a program cannot be turned on with it. The page [Library](/admin/memberships/library/) lists the parts that work.

## Check what it costs

On **Review**, open **Estimate for one month**. Enter how many members you expect, their orders, the average order, the cost of one delivery and the commission. Then select **Estimate**. **Our share after costs** is what is left for Mondapac.

The estimate knows only the numbers you type and the saved draft. It leaves out GST, payment fees, income from passes and fees, and the cost of AI.

## Publish

1. Save the draft and select **Publish**.
2. Read what changes. Each line says whether it is better or worse for members.
3. Under **When**, choose **Now** or **At a set time**. For a change on trial, turn on **Go back to version … later** and choose the day. You cannot choose this together with the next step.
4. If nothing is worse for members, you can turn on **Give it to today's members now**. Otherwise buyers with a level get it when their period ends. Sellers on the plan, and everyone on the default plan, get the new version when it starts.
5. Enter the reason, select **Publish** or **Schedule**, and enter your two-step code.

Some changes open a system request as well. A second person then looks at the change afterwards and can take it back.

### When a change is worse for members

A change that takes something away can start only after a notice. The window says the earliest day. The length of the notice is set under [Law and tax rules](/admin/settings/law-and-tax-rules/). **Mondapac does not tell the members by itself yet, so send them the change yourself.**

## Versions

Open **Versions** to compare two versions, or to bring an old one back with **Make it the draft**. Nothing goes live until you publish that draft.

A version that waits for its start shows at the top of the page. **Cancel schedule** stops it and makes it the draft again.

## Example

The plan Pro gives 20 photos a month for **Background removal**. Nadia wants 40, but only for the winter. She changes the draft, saves it and publishes: **At a set time**, 1 June, **Goes back on** 1 September. More photos are better for the sellers, so no notice is needed. On 1 September the version with 20 comes back by itself.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Someone else saved this draft after you opened it." | Two people edit the same plan | Select **Load the latest** and make your changes again |
| "This cannot go live yet" | A part does not work or a value is outside its limits | Read the lines under it and change the draft |
| "Members need 30 days of notice. Choose a later time." | The change is worse for members | Choose a day after the notice |
| "Add a condition, or turn this way in off." | A way in is on but empty | Do one of the two |
| "This plan is retired. You can see it but not change it." | The plan is no longer used | Copy its parts into another plan |
