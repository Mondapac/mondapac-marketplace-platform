---
title: Buyer site
description: "The folder apps/web: pages, data, languages, and what makes a page fast."
reviewed: 2026-12-30
sources:
  - apps/web/package.json
  - apps/web/proxy.ts
  - apps/web/server.mjs
  - apps/web/app/*/layout.tsx
  - apps/web/.env.example
---

`apps/web` is the website that buyers see. It is a Next.js app on port 3003. It has no data of its own: it asks the API and shows the answer.

## Start it

```bash
pnpm dev:web
```

Open `http://storefront.localhost:3003`. Without settings it shows built-in samples. To see your own database, set `API_BASE_URL` and `STOREFRONT_HOSTS` in `apps/web/.env.local`, as on [Local setup](/developers/get-started/local-setup/).

## The folders

| Folder | What is in it |
| --- | --- |
| `app/(shop)` | The pages for looking and choosing, the cart and the account |
| `app/(checkout)` | Checkout only. It is a separate document |
| `app/api` | What the browser may ask our server for |
| `src` | One folder for each subject: `cart`, `product`, `search` … |
| `messages/en.json` | Every text |

Why checkout is separate is on [Frontend](/developers/architecture/frontend/).

## The way of a page

1. The browser asks for `/p/…`.
2. `proxy.ts` finds the Market from the web address and the language, and sets the security rules of the page.
3. The page asks the API on the server and draws the finished HTML.
4. The browser shows it. Only the parts that react to a click get a script.

So a search engine sees the whole text, and a slow phone shows the product before any script runs.

## What an admin decides, not the code

The home page, the menus, the footer, the pop-ups, the colours and the texts of information pages come from the admin panel. The module behind them is [`storefront`](/developers/modules/storefront/). Before you write a text or a banner into the code, look whether it belongs there.

## Example: show a new fact on the product page

`catalog` now knows whether a product must be kept cold.

1. Check that the answer of the API has the field.
2. Add it to the reader of the product in `src/product`. The reader checks each field, so an old API without it does not break the page.
3. Write the text in `messages/en.json` and show it in the component.
4. Look at the page on a phone, at 375 pixels, in light and dark, and with one very long word, as in German.
5. Run the tests: `pnpm --filter @mondapac/web test`.

## Rules

- Prices and stock come from the API at that moment. Never work out a price in the browser.
- The Halal badge is drawn only from the certification answer of the API.
- Pictures go through the shared picture component. It asks for the right size.
- A new script from another company needs the security tester's review, because of the security rules of the page.
- Search engines may read the site only when `STOREFRONT_INDEXING` is on.

## If something goes wrong

| You see | Look at |
| --- | --- |
| Products you did not make | `API_BASE_URL` is empty, so these are the samples |
| "Unknown host" or an empty page | The address is not in `STOREFRONT_HOSTS` |
| Pictures are missing | `STOREFRONT_IMAGE_ORIGIN` must be the web address of the API |
| A change in the admin panel does not show | The page is kept for a short time. Load it again after a minute |
| No card fields at checkout | The Stripe test keys. See "Try a card payment" on [Tests](/developers/quality/tests/) |
