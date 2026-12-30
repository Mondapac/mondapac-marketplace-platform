---
title: Mega menus
description: Build the bar under the header, choose which pages show it, and turn it on.
reviewed: 2026-12-30
sidebar:
  order: 8
covers:
  - admin:/content/mega-menus
  - admin:/content/mega-menus/[menuId]
  - admin:/content/mega-menus/[menuId]/shown-on
  - admin:/settings/storefront/mega-menu
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/mega-menus/**
---

A mega menu is a bar of topics under the header of the buyer site. When a buyer opens a topic, a panel with links, pictures or a banner can open under it. Browse products and the left menu stay as they are.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Mega menus**. The main switch is under **Settings**, then **Mega menu**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `storefront.mega-menu.read`. To change a draft, it needs `storefront.mega-menu.edit`. To publish, choose pages and turn it on, it needs `storefront.mega-menu.publish`.

![A mega menu in the editor with its menu bar and one item with columns](../../../../assets/admin/rest/mega-menu.webp)

## Build a menu

1. Select **New mega menu** and enter a name. Start empty, from a copy of another menu, or from the category tree.
2. Select **Add items** and tick pages, categories or products, or write a custom link.
3. Open an item and choose what happens under **When a buyer opens this item**: **Just a link**, **Columns**, **Columns and banner**, **Picture tiles** or **Short list**.
4. A column can fill itself from a category. New subcategories then join by themselves.
5. Select **Save draft**, then **Preview** to see it on a desktop and on a phone.
6. Select **Publish**.

## Choose where it shows

One published menu is the **Default**. It shows on every page that has no menu of its own. In the row of a menu, select **Make default…** to change it.

To give a menu to some pages only:

1. In the row, select **Shown on…**.
2. Select **Add pages** and choose groups, pages, categories, stores or brands.
3. For a category, choose whether its subcategories and products follow.

**Shown on** has no draft. **A change there is on the site at once.** Each page of the site has one menu, so giving it to this menu takes it away from the other. A page's own choice wins over its group. The checkout never shows a mega menu.

## Turn it on

A published menu is not on the site until the main switch is on:

1. Open **Settings**, then **Mega menu**.
2. Choose the default menu and turn the switch on.
3. Save.

The line at the top of the list says whether the mega menu is on.

## Example

For Ramadan, Sara copies the default menu, calls the copy "Ramadan" and adds the item "Iftar" with a banner. Omid publishes it. On the first day he selects **Make default…** for it. After Eid he makes the usual menu the default again. No page had to change.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The mega menu is off, so buyers do not see it." | The main switch is off | Turn it on in **Settings** |
| "Publish this menu before you add pages." | Buyers only get published menus | Publish it first |
| "This is the default menu, so it cannot be archived." | Every page needs a default | Choose another default first |
| **Not live** beside a link | The page or category is not on the site | Publish it, or remove the link |
