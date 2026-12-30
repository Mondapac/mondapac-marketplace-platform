---
title: Menus
description: Change the left menu and the Browse products panel of the buyer site.
reviewed: 2026-12-30
sidebar:
  order: 7
covers:
  - admin:/content/menus
  - admin:/content/menus/browse
  - admin:/content/menus/left
  - admin:/content/navigation
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/site-menus/**
---

The buyer site has two fixed menus. The **Browse menu** is the panel that opens with **Browse products**. The **Left menu** stands at the side on computers and at the end of the Browse panel on phones.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Menus**.
- <i class="i-users"></i> **Who can use it:** to see them, the role needs `storefront.page.read`. To change a draft, it needs `storefront.navigation.edit`. To publish, it needs `storefront.navigation.approve`.

The bar under the header is a third menu. It has [its own page](/admin/content/mega-menus/).

![The Browse menu in the editor with its shortcuts and the start of its categories](../../../../assets/admin/rest/menus.webp)

## Change the Browse menu

1. Select **Browse menu**.
2. Under **Shortcuts**, add, move or remove the buttons at the top of the panel.
3. Under **Categories**, leave **All top categories, kept up to date** on, and new categories join by themselves. Turn it off to choose the categories and their order.
4. Look at the preview, and select **Save draft**.
5. Select **Publish**.

A category brings its subcategories with it. An empty category, or one that is switched off, is hidden until it has something to show.

## Change the left menu

1. Select **Left menu**.
2. Add pages, categories, products or links, and drag them into order.
3. Links under the line **Show more** wait behind a button on computers.
4. Select **Save draft**, then **Publish**.

Leave the label of a link empty to use the live name of the page or category. It is then translated by itself, and follows a new name.

## What buyers see

Buyers keep the published menu until you publish the draft. A link whose page is not live is hidden on the site, and the editor shows a mark beside it. **Versions** keeps the earlier menus.

## Example

Ramadan starts in two weeks. Sara adds the shortcut "Dates" on top of the Browse menu and saves. Omid reads the draft and publishes it. After Eid he opens **Versions** and restores the menu from before, and publishes that.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Page not live** beside a link | The page is a draft or archived | Publish the page, or remove the link |
| "The menu holds its most links" | The menu is full | Remove one first |
| "None of the chosen categories is shown now" | All of them are empty or off | Choose others, or turn the automatic list on |
