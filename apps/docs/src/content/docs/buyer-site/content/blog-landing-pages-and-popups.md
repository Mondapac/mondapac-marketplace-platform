---
title: Blog, landing pages and popups
description: The pages and windows that marketing puts on the buyer site, who sees them and when.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - web:/blog
  - web:/blog/[slug]
  - web:/blog/category/[slug]
  - web:/blog/events
  - web:/blog/tag/[slug]
  - web:/l/[slug]
sources:
  - apps/web/src/blog/**
  - apps/web/src/popup/**
  - apps/web/messages/en.json#blog
  - docs/modules/blog/notes.md
  - docs/modules/storefront/storefront.md
---

Marketing works with three things on the buyer site: posts in the blog, landing pages for a campaign, and popups. All of them are made and approved in the admin panel.

- <i class="i-layout"></i> **Where on the site:** `/blog`, `/l/` with the name of the landing page, and popups on some pages.
- <i class="i-users"></i> **Who sees them:** everyone. A popup can be for some areas only.

## Blog

| Address | What it shows |
| --- | --- |
| `/blog` | All posts, the featured one first |
| `/blog/` and the name | One post, with its products |
| `/blog/category/…`, `/blog/tag/…` | The posts of one category or one word |
| `/blog/events` | Events with a day and a place |

A product in a post shows its price and badge of today, not of the day when the post was written. A post that was taken off says "This post is no longer available".

## Landing pages

A landing page is for one campaign, for example `/l/ramadan`. It can have a first and a last day. Outside of them the address leads to "We cannot find that page", and the links in the menus disappear by themselves. When an admin changes the address, the old one leads to the new one.

## Popups

A popup shows on the home page, a category, a product, a store or a landing page. **It never shows in the cart, at checkout or in the account.**

- <i class="i-clock"></i> **At most one in a visit,** and not while the cookie bar, the cart or another window is open.
- <i class="i-bell"></i> **After closing it,** the buyer has some quiet days. How many is a setting under **CMS**, **Popups**, **Settings**.
- <i class="i-receipt"></i> **With things in the cart** it can stay away. That is a setting too.
- <i class="i-lock"></i> **What it remembers** stays in the browser of the buyer. No name is kept.

The sign-up form for guests is a popup as well, see [Sign-up form for guests](/admin/content/guest-sign-up-form/). It is off by default.

## Example

Tom does not see his new popup. He goes through the list: it is approved, it has started, and it is on the home page. Then he remembers that he closed another popup yesterday, so he is in the quiet days. He opens a private window, answers the cookie bar, and there it is.

## If something goes wrong

| What you see | Look at |
| --- | --- |
| No popup | The quiet days, the cart, the page, the dates, and whether popups are on at all |
| The price in a post is not the one in the text | The writer typed a price into the text. Take it out. The product card is right |
| A landing page is gone | Its last day |
