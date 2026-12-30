---
title: Marketing calendar and occasions
description: Plan the year, confirm the dates of holidays, and keep the list of occasions.
reviewed: 2026-12-30
sidebar:
  order: 8
covers:
  - admin:/campaigns/calendar
  - admin:/campaigns/occasions
sources:
  - apps/admin/messages/en.json#campaigns.calendar
  - apps/admin/messages/en.json#campaigns.occasions
  - apps/admin/src/marketing/campaign-calendar.tsx
  - apps/admin/src/marketing/occasions-page.tsx
---

The calendar shows the campaigns and occasions of one year side by side, so you see early what to prepare. An occasion is a holiday or an event, such as Eid al-Fitr or Black Friday.

- <i class="i-calendar"></i> **Where:** open **Marketing**, then **Campaigns**, and select **Calendar**. The list of occasions opens from there.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `marketing.campaign.view`. To change it, it needs `marketing.campaign.manage`.

![The marketing calendar of one year with campaigns and occasions as bars](../../../../assets/admin/rest/campaign-calendar.webp)

The outlined bar before an occasion is the time to prepare. Days are on the clock of the Market.

## Confirm the dates of an occasion

Ramadan, Nowruz, Easter and others fall on other days each year. The platform never works out these dates. An admin confirms them, once for each year.

1. Find the occasion under **Occasions**. It says **Dates not confirmed**.
2. Look up the dates in a source you trust.
3. Select **Confirm dates…**, enter the first and the last day, and select **Save dates**.

Select **Plan a campaign** beside an occasion to open the campaign form for it. If you change the dates later, campaigns you already made keep their own dates.

## Keep the list of occasions

Open **Occasions**.

- **Add occasion** makes a new one: its name, when it usually falls, how many weeks you need to prepare, the categories that matter, and a suggested text. The dates can wait.
- **Shown** decides whether new campaigns can choose it. Off, it also leaves the calendar. Campaigns that have it do not change.
- **Remove** deletes an occasion that no campaign has. It cannot be brought back. If a campaign has it, turn off **Shown** instead.

## Example

It is November. The calendar says **Dates not confirmed** beside Ramadan and Eid al-Fitr, with 6 weeks to prepare. Sara looks up the dates in a source she trusts, enters them, and the outlined bar shows that the work starts in the last week of December.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The first day must be in" the year | You entered a day of another year | Change the year of the calendar, or the day |
| "An occasion can last at most 62 days." | The last day is too late | Check the last day |
| "A campaign has this occasion now, so it cannot be removed." | Somebody planned a campaign with it | Turn off **Shown** |
