---
title: Home and the frame of the site
description: What stands on every page of the buyer site, what the home page is made of, and who changes each part.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - web:/
  - web:/express
  - web:/gift-cards
  - web:/recipes
  - web:/new
  - web:/best-sellers
  - web:/certified
  - web:/browse
  - web:/delivery-area
  - web:/offline
sources:
  - apps/web/src/shell/**
  - apps/web/src/home/**
  - apps/web/src/slider/**
  - apps/web/src/errors/**
  - docs/modules/storefront/site-menus.md
  - docs/modules/storefront/footer.md
---

Every page of the buyer site stands in the same frame: a header, a menu and a footer. The home page is a list of sections that an admin puts together. Read this page when a buyer says "I do not see …" and you want to know where that part comes from.

- <i class="i-home"></i> **Where on the site:** the address `/`.
- <i class="i-users"></i> **Who sees it:** everyone, also without an account.

![The home page with the header, the menu on the left, a slider, the categories and the stores nearby](../../../../assets/buyer/home.webp)

## The frame

| Part | On a computer | On a phone | Where the content comes from |
| --- | --- | --- | --- |
| <i class="i-search"></i> **Header** | Logo, search, **Deliver to**, **Log in**, cart | The same, with a button for the menu | Logo and colours: **Settings**, **Appearance** |
| <i class="i-layout"></i> **Mega menu** | A bar under the header | Inside **Menu** | **CMS**, **Mega menus** |
| <i class="i-menu"></i> **Left menu** | On the left. A logged-in buyer sees the account menu there too | At the end of **Browse** | **CMS**, **Menus** |
| <i class="i-home"></i> **Bar at the bottom** | Not shown | Home, Search, Browse, Cart, Account | Fixed in the code |
| <i class="i-columns"></i> **Footer** | On every page but checkout | The same | **CMS**, **Footer** |

A link shows only while its page works. An empty category or a page that is not published disappears from the menus by itself, and comes back later. The admin panel says why under the link.

## The sections of the home page

An admin chooses the sections under **CMS**, **Pages**, **Home**. The usual ones are a slider, tiles, categories, rows of products (showcases) and stores near the buyer.

- <i class="i-map-pin"></i> **It depends on the place.** Stores and some rows follow **Deliver to**.
- <i class="i-user"></i> **It depends on the person.** Rows such as **Recently viewed** and **Picked for you** need the cookie choice **Personalization**. Without it they are not there.
- <i class="i-alert-circle"></i> **One part can fail alone.** It then says "This section didn't load." with **Try again**. The others go on.

## Pages that wait

These addresses exist, but say only "We are still building this page": `/browse`, `/new`, `/best-sellers`, `/certified`, `/express`, `/gift-cards`, `/recipes` and `/delivery-area`. Search engines are told not to list them, and the menus leave them out. An information page that nobody has published says the same, see [Information and legal pages](/buyer-site/content/information-pages/).

## When something is not there

| Page | When a buyer sees it |
| --- | --- |
| "We cannot find that page" | The address is unknown. It offers a search and links |
| "This page did not load" | Something failed on our side. It has **Try again** and sometimes a **Reference** |
| "You are offline" | The device has no connection. Pages seen before can still open, with a warning that prices may be old |

If a buyer sends you the reference, give it to the technical team. It leads to the line in the log.

## Example

A buyer writes: "Yesterday there was a link Drinks on the left, today it is gone." Omid opens **CMS**, **Menus**. Beside Drinks it says that the category has no products. The only store with drinks went on holiday. Nothing is broken: the link comes back with the products.
