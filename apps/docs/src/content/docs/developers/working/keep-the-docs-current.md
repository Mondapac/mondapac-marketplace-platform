---
title: Keep the documentation current
description: What to do with the documentation when you change the platform.
reviewed: 2026-12-31
sources:
  - apps/docs/scripts/touched.mjs
  - apps/docs/scripts/check-docs.mjs
  - apps/docs/scripts/check-layout.mjs
  - apps/docs/scripts/lib/sources.mjs
---

The documentation changes in the same pull request as the code. CI helps: it names the pages your change makes out of date.

## When you change something

1. Run this before you push:

   ```bash
   pnpm docs:touched
   ```

2. Read each page it names.
3. If the page is wrong now, correct it. If it is still true, set its `reviewed` day to today.
4. When you add a screen or an API module, write its page, or add it to `covers` of the page that explains it.
5. When you switch a feature on, remove `offByDefault` from its page, and from its Persian page in `fa/`.

For example, you rename the button **Mark ready** to **Order is packed**. The text lives in `apps/seller/messages/en.json` under `orders`, and the page [Orders](/seller/sales/orders/) lists that part as a source:

```text
docs: this change touches what these pages describe:
  apps/docs/src/content/docs/seller/sales/orders.md
    because of apps/seller/messages/en.json#orders
```

You correct the name in the steps, take the picture again, and the check is green.

## What CI checks

| Check | Fails when |
| --- | --- |
| Pages your change touches | The code a page describes changed, and the page did not |
| Every screen has a page | A screen or a module has no page and is not in `apps/docs/pending/` |
| Sources exist | A page names a file that was moved or removed |
| Links | A link leads nowhere, or a public page links to a team page |
| Persian pages | A translation has other steps, rows, pictures or links than its English page. One that is only behind is named and does not fail. See [Translate a page](/developers/working/translate-a-page/) |
| Layout | A page or a table scrolls sideways, or a table column is squeezed, on a desktop, a laptop or a phone |

A page that was checked today or yesterday is not asked for again.

## Look at your pages

The layout check finds what can be measured. It does not see an ugly page, so look at every page you wrote or changed, on a wide window and at the width of a phone, before you ask for a review. To run the check on your computer, build the site first:

```bash
pnpm --filter "@mondapac/docs..." build
pnpm --filter @mondapac/docs check:layout
```

To check only some pages, add a part of their address:

```bash
pnpm --filter @mondapac/docs check:layout seller/sales
```

It opens the pages in Chrome. With another Chromium, put its path in `DOCS_BROWSER`.

## Choose good sources

A source is the code that decides what the page says. Name little and name it exactly: a page with broad sources goes red for changes that do not concern it.

- The texts of the screen, as a part of the file: `apps/seller/messages/en.json#orders`
- A setting: `config/markets/AU.json#wallet`
- One file, or a few with a pattern: `apps/api/src/modules/wallet/contracts/*.ts`

Tests and translations never count.

## Pages made from the code

The API reference and the pages about environment variables, modules, permissions and decision records are written again at every build. Correct them where they come from: the description in the controller, the comment in `.env.example`, the comment above the permission.

## Once a month

One short pull request checks the pages that nobody has looked at for the longest time:

```bash
pnpm --filter @mondapac/docs touched --oldest 20
```
