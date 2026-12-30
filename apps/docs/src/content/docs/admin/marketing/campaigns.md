---
title: Campaigns
description: Put promotions, site content, links and messages under one name, one time and one budget, and see what they brought.
reviewed: 2026-12-30
sidebar:
  order: 6
covers:
  - admin:/campaigns
  - admin:/campaigns/new
  - admin:/campaigns/[campaignId]
  - admin:/campaigns/[campaignId]/edit
sources:
  - apps/admin/messages/en.json#campaigns
  - apps/admin/src/marketing/campaign-page.tsx
  - apps/admin/src/marketing/campaign-form.ts
  - apps/admin/src/marketing/campaign-links.tsx
  - apps/admin/src/marketing/campaign-content-card.tsx
  - apps/api/src/modules/marketing/domain/campaign.ts
---

A campaign gathers everything you do for one goal, for example Ramadan or the opening of a new area: its promotions, its pages and popups, its links and its messages. It has one time, one budget and one report.

A campaign does not start a promotion. Each promotion keeps its own dates, rules and budget.

- <i class="i-tag"></i> **Where:** in the menu of the admin panel, open **Marketing**, then **Campaigns**.
- <i class="i-users"></i> **Who can use it:** to see campaigns, the role needs `marketing.campaign.view`. To make and change them, it needs `marketing.campaign.manage`.

![The Campaigns list with the status, goal, dates and used budget of each campaign](../../../../assets/admin/rest/campaigns.webp)

## Create a campaign

1. Select **New campaign**.
2. Enter a **Name** that only admins see, and choose the **Goal**, for example **New buyers**. The results are measured against it.
3. Choose the **Type**: **Platform campaign** (Mondapac pays), **Shared with sellers** (Mondapac and the sellers who join pay together), or **Local campaign** (only for some delivery areas).
4. Choose an **Occasion** if there is one. The page then shows when to start preparing and a suggested text.
5. Set the start and the end. For a whole last day, choose 12:00 am of the next day.
6. Turn on **Total budget limit** and enter the budget. It is what Mondapac pays through all promotions of the campaign.
7. Select **Create draft**.

Nothing starts yet. A campaign can run for at most 366 days.

## Fill it

On the page of the campaign:

![The page of one campaign with its promotions and its links](../../../../assets/admin/rest/campaign.webp)

- <i class="i-tag"></i> **Promotions:** select **Choose promotions…**. Only the platform's own promotions can join, and each is in one campaign at a time.
- <i class="i-layout"></i> **Pages, popups, slides and showcases:** select **Choose site content…**. Each still needs its own approval. Where the campaign controls the dates, a popup, slide or showcase shows only while the campaign runs.
- <i class="i-link"></i> **Campaign links:** select **Add link…** for each place you post or print, so you can see which place brings buyers.
- <i class="i-users"></i> **Partner codes:** select **Add partner…** to give a discount code of this campaign to a cook or a local page. You see the orders it brings. Nobody is paid automatically.
- <i class="i-mail"></i> **Emails and phone notifications:** see [Campaign messages](/admin/marketing/campaign-messages/).

The word **Not ready** beside an item says why, for example "It is paused" or "Its dates do not cover the whole campaign". This does not stop the campaign.

## Start and stop it

| To do this | Select | What happens |
| --- | --- | --- |
| Start it at its time | **Schedule…** | It starts and ends by itself. A large budget, or none, asks for a two-step code |
| Take it back before the start | **Back to draft…** | It does not start until you schedule it again |
| Stop it early | **End now…** | It cannot be undone. Its promotions go on until their own end, so pause them too if they must stop |
| Run it again | **Duplicate** | You get a new draft |
| Remove a draft | **Delete…** | It cannot be undone. The promotions and the content stay |

## The budget

The budget counts what Mondapac pays through the promotions while the campaign runs. The sellers' part is not in it. It is checked every 5 minutes, so a campaign can go a little over.

At 80% you get a notification. When the budget is used up, all promotions of the campaign are paused. To go on, raise the budget first with **Edit**, then resume each promotion yourself.

## Links

A link has an **Address**, 3 to 40 small letters, digits and hyphens. It can never be changed, because it may be printed. A link goes on opening its page after the campaign.

**Counting** switches the count of a link on or off. Openings are numbers only: no buyer is stored. A link that somebody opened cannot be removed. If the market does not count links, the card says so, and links only open their page.

## Read the results

**Results** shows the orders the campaign brought, the sales, the average order, new buyers and repeat orders, the discount cost and the net revenue. An order counts when a link or a partner code brought it, or when it used a discount of the campaign.

If a buyer typed a partner's code, the order counts for the partner. Otherwise it counts for the last campaign link the buyer opened in the 7 days before.

Two things to know before you use the numbers:

- One order can count in two campaigns. Do not add campaigns together.
- Small groups are hidden, so no buyer can be recognised. **Not enough data yet** means fewer than the number of orders the page names.

## Example

For Ramadan, Sara creates "Ramadan 2027" with the goal **Bigger baskets** and a budget of $3,000. She adds a **Spend more save more** promotion, a landing page and a slide. She makes two links, one for Instagram and one for a flyer, and schedules the campaign. After two weeks the flyer link has 12 openings and the Instagram link 640, so she prints no more flyers.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The campaign budget is used up" | Its promotions are paused | Raise the budget, then resume each promotion |
| "One of these promotions is already in another campaign." | A promotion is in one campaign at a time | Take it out there first |
| "The end of this campaign has passed." | A campaign cannot be scheduled in the past | Edit it and choose a later end |
| "This campaign has ended, so it cannot be edited." | Its results are final | Select **Duplicate** to run it again |
| "This address is already used." | Another link has it | Choose another address |
