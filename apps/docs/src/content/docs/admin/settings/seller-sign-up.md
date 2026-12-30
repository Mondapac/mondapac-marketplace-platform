---
title: Seller sign-up
description: Open or close the door for new sellers, set the answer time, and switch the ABN check and the reminders on.
reviewed: 2026-12-30
offByDefault:
  switch: Seller sign-up
  where: Settings, Seller sign-up. Each service area also has its own switch for sign-up.
  before:
    - The real Seller terms are published.
covers:
  - admin:/settings/seller-sign-up
sources:
  - apps/admin/messages/en.json#seller-sign-up-setting
  - apps/admin/src/seller-sign-up-setting/**
---

Here you decide whether new shops can make a seller account by themselves, and how fast Mondapac answers them.

- <i class="i-store"></i> **Where:** open **Settings**, then **Seller sign-up** under **Sellers**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.seller-sign-up.view`. To change it, it needs `settings.seller-sign-up.manage` and a two-step code.

![The Seller sign-up settings with the switch for new sellers, the days to answer and the ABN check](../../../../assets/admin/rest/seller-sign-up.webp)

## Open or close it

**Accept new sellers** opens or closes sign-up for the whole Market. When it is closed, the Sell page and the seller panel say so, and nobody can make a seller account there.

People who already have an account are not affected. They sign in and finish their application. Invitations to the team of a shop keep working.

To close one city only, use the switch of the [service area](/admin/settings/service-areas/).

## Set the answer time

**Business days to answer an application** gives each seller an answer date when they send the application. Applications that are waiting keep the date they were given. When the day passes, nothing is approved by itself. The queue shows the most urgent application first.

## Check ABNs automatically

**Check ABNs automatically** asks the business register about the ABN of each seller. Sellers never wait for it. When it is off, a reviewer compares each ABN by hand. It needs the key of ABN Lookup on [Connections](/admin/settings/connections/).

## Remind sellers automatically

**Remind sellers automatically** sends an email to sellers who started an application and did not send it, 1, 3 and 7 days after they last worked on it. It is off until you turn it on. Turn it on only when the platform sends real emails. More in [Remind a seller to finish an application](/admin/sellers/unfinished-applications/).

## Example

Forty shops apply in one week. The team cannot read them all in time. Omid does not close the sign-up. He changes the days to answer from 3 to 5. New applicants see the later date. Those who already sent theirs still get an answer in 3 days, so the team begins with them.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The ABN Lookup key is not set, so nothing is checked yet." | The switch is on without a key | Select **Open ABN Lookup connection** and add the key |
| "Someone changed this setting." | Another admin was first | Reload the page |
