---
title: marketing
description: Campaigns, occasions, campaign emails, links that are counted, and shops that invite shops.
reviewed: 2026-12-30
covers:
  - module:marketing
sources:
  - apps/api/src/modules/marketing/domain/campaign.ts
  - apps/api/src/modules/marketing/domain/campaign-email.ts
  - apps/api/src/modules/marketing/contracts/permissions.ts
---

`marketing` puts things together that belong to one idea: "Ramadan 2027" has three discounts, a landing page, a popup, an email and a budget. It owns the campaign, not its parts. A discount stays in `promotions`, and a page stays in `storefront`.

## Main ideas

- <i class="i-flag"></i> **Campaign.** Draft, scheduled, running, ended. Its budget is watched every few minutes.
- <i class="i-calendar"></i> **Occasion.** Ramadan, Easter, Nowruz. Dates that move each year are confirmed by an admin.
- <i class="i-mail"></i> **Campaign email.** Draft, scheduled, waiting for approval, sending, sent or stopped.
- <i class="i-link"></i> **Campaign link.** An address of our own, `/go/…`, that we can count.
- <i class="i-users"></i> **Source.** Which campaign, friend or shop brought this buyer or this order.

## What talks to it

- The [admin panel](/api/reference/marketing/admin/), under **Marketing**, and the [seller panel](/api/reference/marketing/seller/) for inviting other shops.
- `reporting` asks it which orders belong to a campaign.

## Work in the background

Jobs check budgets, send emails in small groups, and see whether a shop that was invited has reached its goal.

## Example

An email goes to 4,000 buyers. The panel first shows how many get it: only people who agreed to marketing mail, and who had fewer than two such mails this week. An admin sends a sample to themselves and plans it for Friday, 10:00 in the time of the Market. The worker writes a row for each person **before** it sends. If it stops half way, it goes on with the rest, and nobody gets the mail twice.

## When you change it

- Consent comes from `legal`, every time, at the moment of sending. Never copy it.
- Every marketing mail has a working way to unsubscribe, and the texts need the owner's yes.
- We count clicks, not people. A link never carries who opened it.

## If something goes wrong

| You see | Look at |
| --- | --- |
| Fewer people than expected | Consent and the limit for each week |
| The campaign stopped by itself | Its budget is used up |
| No mail leaves | Email sending is not set up on this stack, or the worker is down |
