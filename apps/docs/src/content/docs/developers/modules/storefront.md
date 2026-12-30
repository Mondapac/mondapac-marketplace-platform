---
title: storefront
description: "The content of the buyer site: pages, menus, sliders, showcases, popups, look and SEO."
reviewed: 2026-12-30
covers:
  - module:storefront
sources:
  - apps/api/src/modules/storefront/contracts/storefront.facade.ts
  - apps/api/src/modules/storefront/domain/page-schedule.ts
  - apps/api/src/modules/storefront/contracts/permissions.ts
---

`storefront` holds what an admin builds under **CMS**. It is about content and order, never about products: a showcase says "the ten best sellers of Bakery", and `search` finds which ones these are.

Do not mix it up with `apps/web`. That is the website. This module gives it its content.

## Main ideas

- <i class="i-file"></i> **Page.** A system page such as Home, or a page an admin made. It is a list of blocks in slots.
- <i class="i-image"></i> **Slider, popup, showcase.** Things from a library. They are placed on pages, and one can be on many.
- <i class="i-menu"></i> **Menus and footer.** Each has a working copy and a live version.
- <i class="i-copy"></i> **Version.** Every save and publish makes a new version that never changes. Restoring an old one makes a new version with the old content.
- <i class="i-calendar"></i> **Schedule.** A version that goes live at a time, and can go back by itself.

## What talks to it

- The [buyer site](/api/reference/storefront/site/) reads what is live. The [admin panel](/api/reference/storefront/admin-pages/) edits.
- `languages` collects the texts to translate. `marketing` puts pieces into a campaign.

Links are kept as **what** they point to (this category), not as a web address. When a category gets a new address, no link breaks.

## Work in the background

Jobs start planned pages every minute, check that sliders and showcases still have something to show, and delete old preview links.

## Example

An admin wants another home page for Ramadan. They edit the draft, open the preview on a phone, and plan it from 8 February 05:00 until 10 March. At five the version goes live, and on 10 March the old one comes back. If somebody edits the page meanwhile, the panel warns them.

## When you change it

- A new block needs its fields and limits here, its drawing in `apps/web/src/storefront`, and its form in the admin panel. A test fails when one is missing.
- Text of an admin is shown as text. No HTML from a field ever reaches the page.
- Read what is live from the live version, never from the newest one.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A change is not on the site | Was it published? The site also keeps answers for some seconds |
| A showcase is hidden | It has too few products. Its health says so |
