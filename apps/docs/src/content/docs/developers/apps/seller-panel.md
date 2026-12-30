---
title: Seller panel
description: "The folder apps/seller: what is special about the panel of the stores."
reviewed: 2026-12-30
sources:
  - apps/seller/src/nav.ts
  - apps/seller/app/manifest.webmanifest/**
  - apps/seller/app/sw.js/**
  - apps/seller/package.json
---

`apps/seller` is where a store does its work: orders, products, stock, money. It is a Next.js app on port 3001 and is built like the [admin panel](/developers/apps/admin-panel/). Read that page first. This one has only what is different. What the store sees is in the seller guide, for example [Orders](/seller/sales/orders/).

## Start it

```bash
pnpm dev:seller
```

Open `http://seller.localhost:3001`. The sample data has stores you can sign in with: see [Try with sample data](/developers/get-started/sample-data/).

## What is different

- <i class="i-store"></i> **It knows one store.** Which store it is comes from the session. No page and no form sends the id of the store.
- <i class="i-clock"></i> **A store has a state.** Not approved, approved, paused, suspended. Many pages look different in each. Before the approval a store can prepare things but not sell.
- <i class="i-users"></i> **Members have roles.** A store can have several people. What each may do comes from the role, as in the admin panel.
- <i class="i-bell"></i> **It works on a phone at a counter.** A new order rings and shows on the screen. The panel can be installed like an app and can send push notices, both in the language of the member.
- <i class="i-sliders"></i> **Some pages depend on a switch.** An admin turns features on for the Market or for one store. The panel asks the API what is on.

## The order screen

This is the busiest page, and it is often used on a tablet beside the counter. So:

- On a phone and a tablet, buttons are at least 44 pixels high.
- The page looks for new orders by itself.
- Two people can press **Accept** at the same moment. The API lets one win. The other sees that it is done already.

## Example: add a field to the store profile

A store wants to show the languages its team speaks.

1. The API: a column and a field in the profile of `sellers`. See [API](/developers/apps/api/).
2. The panel: a field in `src/store-profile`, with a label and a short hint.
3. Decide what happens before the approval: can the store already fill it in?
4. Decide whether a change needs a check by an admin before buyers see it.
5. Test with an owner, and with a member who may only see orders.
6. The buyer site shows it. See [Buyer site](/developers/apps/buyer-site/).

## The agent portal

`apps/agent` on port 3004 is a small app of the same kind for marketers. It is not open to the public yet. See [agents](/developers/modules/agents/).

## If something goes wrong

| You see | Look at |
| --- | --- |
| `access.seller-not-approved` | The store is not approved. Use another sample store, or approve it in the admin panel |
| No sound for a new order | The browser allows sound only after the first click on the page |
| No push notice on your computer | The keys for push are not set (`WEB_PUSH_VAPID_…`) |
| You are signed out all the time | You use `localhost`. Use `seller.localhost` |
