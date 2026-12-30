---
title: Members
description: Find the members of the club, give a level by hand, and pause the club for one customer.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - admin:/memberships/members
offByDefault:
  switch: The buyer club
  where: Memberships > Programs > the buyer club > Program is on
  before:
    - Every benefit in the live levels is available
    - The levels are published
sources:
  - apps/admin/messages/en.json#memberships
  - apps/admin/src/memberships/members/**
---

This list shows every customer and seller on a plan: the level, how they got it, what counts for it, and until when.

- <i class="i-star"></i> **Where:** in the menu of the admin panel, open **Memberships**, then **Members**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what). Without access to customers, their names are hidden.

## Read the list

| Column | What it says |
| --- | --- |
| **Level** | The level now, or **No level** |
| **How they got it** | **By orders**, **Given by an admin**, **Invite**, **Pass**, **Taken with points**, or **Everyone** for the default level |
| **Spend** and **Orders** | What the last count found. An order of today may show tomorrow |
| **Until** | The last day of the level |

The views at the top show common groups, such as **Ending in 30 days** and **Paused**. On the page of a customer, the card **Club** shows the same facts and the last changes.

## Give a level by hand

1. Open the **Actions** menu of a customer and select **Give a level…**. For several customers, tick them and use **Bulk action**.
2. Choose the level and its last day, and enter a reason. Other admins read the reason, so write no private details in it.
3. For several customers, select **Continue**. You see how many go up, go down or stay as they are.
4. Confirm, and enter your two-step code.

Each admin can give a level to a limited number of customers a day. Above it, the whole change goes to a second admin in **System requests**, and nothing happens until they approve. If **Review** is off for Money in **Approval rules**, a change above the limit is refused. Choose fewer customers, and do the rest the next day.

Sellers do not get a level here. **Change plan…** opens the seller's own page.

### Take a bulk change back

Select **Bulk changes**, find the change and select **Undo**. Each customer goes back to what they had, for the time that was left. A customer who was changed again since is left alone.

## Pause the club for one customer

Select **Pause the club…** and enter a reason. The club gives this customer nothing until you select **Start the club again…**. Their orders still count, so they come back at the level they have earned.

## Who can do what

| To do this | The role needs |
| --- | --- |
| See the members | `memberships.member.view` |
| Give a level, pause the club or start it again, undo a bulk change | `memberships.member.grant`. All but pausing ask for a two-step code |
| Export the list | `memberships.member.export`, and a two-step code |
| Share a saved filter | `memberships.saved-filter.share` |

The file of an export has the email of each customer. Each export is recorded.

## Example

Twelve customers helped to test the club. Nadia ticks them, selects **Give a level…**, Silver, until 31 December, with the reason "Tested the club in May". The window says that 10 go up and 2 have as much already. She confirms. A week later she sees that the last day was wrong. She opens **Bulk changes**, selects **Undo**, and gives the level again.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Nobody would change" | Each customer has as much already, or the club is paused for them | Go back and choose another level or date |
| "The club is paused for this customer. Start it again first." | A paused customer gets no level | Start the club again, then give the level |
| "No level can be given now" | No level above the first one is live | [Publish a level](/admin/memberships/plan/#publish) first |
| **Program off** on the customer's card | The buyer club is off | Nothing. The level works when the program is on |
