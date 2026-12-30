---
title: Take the pictures
description: How to make the pictures of the guides, always with the same sample data.
reviewed: 2026-12-30
sources:
  - apps/docs/pictures/*
---

Every picture comes from the running platform, never from a drawing. A script takes them, so a picture can be taken again after each change and all pictures look alike.

:::caution[Only on a throwaway machine]
The scripts fill the database of `docker compose` with sample data and switch every feature on. Use a cloud container. Never run them where you keep data you need.
:::

## The rules

1. **Full sample data.** A list has rows, a chart has a line, a form is filled in.
2. **Everything is on.** The picture stack switches on every feature that can be switched on, also the ones that are off for buyers today. Nothing outside the stack changes.
3. **The same store everywhere.** The pictures show Kedron Family Butchers, a sample store.
4. **No real person, address, card or key** in a picture.
5. **Light theme, 1280 × 800.** For a phone picture use `phone: true`.

## Start the platform for the pictures

```bash
pnpm install
pnpm build
bash apps/docs/pictures/stack.sh up
```

It takes about half an hour the first time, most of it waiting: the platform limits how fast one address may order, and all sample orders come from one. It does this:

| Step | What it makes |
| --- | --- |
| Database | All migrations, and a mark that says "sample data only" |
| Switches | Every feature switch in a **local copy** of the Market file (`.local/markets/AU.json`) |
| Sample data | 22 stores, 107 products, 30 buyers and their orders, reviews, pages and a blog |
| A busy store | A full day of orders for Kedron Family Butchers, at every stage |
| Panel settings | The switches an admin has in the panel |
| Courier day | Nine Scheduled deliveries with the test fleet, at every stage, and one courier invoice with lines to decide |
| Admin queues | Brands, tags, business activities, customer groups, and one or two waiting items in each review queue of the admin panel |
| Apps | The API, the worker, the two panels and the buyer site |

Payments go to a stand-in on the same machine, not to Stripe. Mails land in Mailpit.

To stop the apps, run `bash apps/docs/pictures/stack.sh down`. To start them again on the same data, run it with `apps`.

## Add a picture

1. Add one entry to the file of your guide in `apps/docs/pictures/shots/`:

   ```js
   {
     name: 'seller/orders-reject',
     app: 'seller',
     as: 'kedron',
     path: '/orders',
     steps: async (page) => {
       await page.getByRole('button', { name: /^Actions for order/ }).first().click();
       await page.getByRole('menuitem', { name: 'Reject…' }).click();
     },
   }
   ```

2. Take it:

   ```bash
   node apps/docs/pictures/shoot.mjs seller/orders-reject
   ```

3. Look at the picture, then use it in the page. Describe in the square brackets what the picture shows, for people who cannot see it:

   ```md
   ![The window that asks for the reason of a rejection](../../../../assets/seller/orders-reject.webp)
   ```

| Field | Meaning |
| --- | --- |
| `name` | The file in `apps/docs/src/assets/`, without `.webp` |
| `app` | `seller`, `admin` or `web` (the buyer site) |
| `as` | Who is signed in: a store such as `kedron`, `admin` or `reviewer`, a buyer such as `alex`. Leave it out for a guest |
| `path` | The address after the host name |
| `steps` | What to click before the picture |
| `part` | A CSS selector, to take one part of the page |
| `phone` | `true` for a phone |

## Samples to make by hand for the Seller guide

`stack.sh up` does not make these. Make them before you take the pictures of the pages named here. Nothing of this leaves the machine.

| Page | What to make first |
| --- | --- |
| Refer a seller | Set `marketing.sellerReferral` to `{ "enabled": true }` in `.local/markets/AU.json`, start the apps again with `stack.sh apps`, publish the terms in the admin panel on **Seller referral**, then create the code as Kedron |
| Category proposals | In the admin panel, allow category proposals for Kedron. Kedron needs one product of its own |
| Discounts, Campaigns | As Kedron, create a sale and a buy X get Y. As admin, approve them and create two co-funded campaigns. Join one of them as Kedron |
| Exclusive perks | Create the discount for exclusive customers |
| Products, Value suggestions | As Kedron, add two products, submit one of them, and suggest two values |
| Members | Turn on two-step verification for Kedron, invite three people, accept two of the invitations, then turn two-step verification off again: `shoot.mjs` signs in without a code |
| Performance | Select **Refresh now** and wait two minutes |
| Dashboard of a new store | Approve Taringa Fresh Produce in the admin panel |
| Stock locations, Stock, New offers | Add a second location, Cool room, and give Diced lamb some stock there |

The sample stores may stand in a real street. No picture shows its name: in the local database, change the first line of the address of Kedron's stock location to 1 Example Street.

## Samples for the Admin guide, daily work

`admin-queues.mjs` and `courier-day.mjs` make the samples of the Admin guide, daily work. `stack.sh up` runs both. Run one again by hand when a queue is empty, because somebody decided on its items: it adds only what is missing.

Every script that makes samples stops before the first one, unless the API uses a database with the mark of the sample data. A new script calls `adminOnMarkedDatabase` (`apps/docs/pictures/marked-database.mjs`) first.

- Run one script at a time. Each one signs in with the two-step code of the sample admin, and a code works once. After too many wrong codes the platform stops the sign-in of that admin for a day.
- The list of issuers holds the names of real organisations. Take the picture of the sample issuer, not of the list.

## Samples for the Admin guide, from Analytics to Settings

The pictures of the Admin guide, from Analytics to Settings, need promotions, a campaign, referral rewards, popups and some settings that `stack.sh up` does not make.

1. In `.local/markets/AU.json`, under `marketing`, set `sellerReferral` and `campaignLinks` to `{ "enabled": true }`, and `campaignDisplay` to `true`.
2. Write `.local/on-call.json` with invented names, `example.com` addresses and no real phone number, in the shape of `config/security/on-call.example.json`.
3. Start the apps again: `SECURITY_ON_CALL_FILE=$PWD/.local/on-call.json bash apps/docs/pictures/stack.sh apps`.
4. Make the samples: `node apps/docs/pictures/admin-samples.mjs`. A second run changes nothing. Run it only on the picture stack of this machine, never through a tunnel.

`shoot.mjs` and `admin-samples.mjs` sign in as the same admin, and a two-step code works once. Wait half a minute between them.

## Samples for the Buyer guide

`stack.sh up` does not make these either. Run this once after it, before you take the pictures of the buyer site:

```bash
node apps/docs/pictures/buyer-samples.mjs
```

It switches on account deletion, points, the buyer club and Invite friends, makes two offers, and gives the sample buyer Alex points and store credit. It also approves the halal labels that wait for a review, publishes the help page, and empties the benefits of the club, because none of them works yet. It records three made-up answers of a tax adviser, because the platform refuses rewards without them. A second run changes nothing. It empties the queue of label reviews, so take the pictures of the Admin guide first.

## What stays off

- **Paying with store credit at checkout.** The API refuses to start with it until it has been tried in full. Explain it without a picture of the checkout.
- **AI features.** They need a provider. Show the settings page, never made-up AI answers.
- **Courier companies.** A test fleet takes the bookings instead.
