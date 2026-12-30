---
title: Customer groups
description: Put customers in a group by hand or by conditions, and use the group for a promotion.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - admin:/customers/groups
  - admin:/customers/groups/[groupId]
sources:
  - apps/admin/messages/en.json#customers.groups
---

A group is a named set of customers. A promotion can then be only for this group, for example "a voucher for everybody who bought once".

- <i class="i-users"></i> **Where:** in the menu, under **Customers**, select **Customer groups**.
- <i class="i-users"></i> **Who can use it:** admins who can see customers. To make or change groups, your role needs the permission for it.

![The list of customer groups with their kind and number of members](../../../../assets/admin/daily/groups.webp)

## Two kinds of groups

| Kind | How it works | Use it for |
| --- | --- | --- |
| <i class="i-user"></i> **Added by hand** | You add and remove customers | Guests of an event, testers |
| <i class="i-zap"></i> **By conditions** | Whoever meets the conditions is in it, and leaves it when they no longer do | Newcomers, loyal buyers, an area |

You cannot change the kind after the group is made.

## Make a group with conditions

1. Select **New group…** and type a **Name**.
2. Choose **By conditions**.
3. Under **Start from**, choose a starting point, such as **Newcomer**, **Bought once**, **Loyal**, **Leaving**, **Region** or **Category interest**. It fills in the conditions.
4. Change the numbers if you want. A customer must meet every condition that is on.
5. Read how many customers meet the conditions now.
6. Select **Create group**.

![The window for a new group with the choice Added by hand or By conditions, and a starting point](../../../../assets/admin/daily/group-new.webp)

:::caution[What a group must never be]
Conditions look only at orders, delivery areas and categories. Never use a group to guess somebody's religion, ethnicity or health, and never write personal details in its name.
:::

## Fill a group by hand

1. Make the group with **Added by hand**.
2. Open **Customers** and tick the people.
3. Select **Bulk action**, **Add to group…**, choose the group and select **Add to group**.

On the page of one customer, the card **Groups** does the same for that person.

## Change or end a group

- <i class="i-pencil"></i> **Edit…** changes the name and the conditions. For a group made by hand it is called **Rename…**. If a promotion uses the group, the change counts right away. The window warns you.
- <i class="i-inbox"></i> **Archive…** ends it. The promotions no longer reach anybody through this group.
- <i class="i-arrow-left"></i> **Restore…** in the tab **Archived** brings it back.

## Example

You want people who bought once to come back. You choose **By conditions** and start from **Bought once**: exactly 1 order, more than 14 days ago. "312 customers meet these conditions now." You save it as "One order, two weeks ago" and use it in a promotion of $5 off. When somebody orders again, that person leaves the group by itself.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "The conditions can't be read, so no one is in this group now." | A condition points at something that is gone | Edit the group and set the conditions again |
| A customer is missing in a group by area | The area is saved from new orders only | Wait for the next order, or add a group by hand |
| "There is no group to pick. Make one under Customer groups." | Only groups by hand can be filled | Make a group **Added by hand** |
| "This group is archived. Its members stay, but no one can be added." | It was ended | Select **Restore…** first |
