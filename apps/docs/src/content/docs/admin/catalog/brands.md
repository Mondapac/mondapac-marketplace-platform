---
title: Brands
description: Approve the brands that stores propose, join two spellings of one brand, and fill the brand page.
reviewed: 2026-12-30
sidebar:
  order: 8
covers:
  - admin:/catalog/brands
  - admin:/catalog/brands/[brandId]
  - admin:/catalog/brands/new
  - admin:/catalog/brands/duplicates
  - admin:/catalog/brands/unlinked
sources:
  - apps/admin/messages/en.json#brands
---

Each brand has one entry and one page in the shop. If every store typed the name in its own way, buyers would find "Al Noor", "AlNoor" and "AL-NOOR" as three brands. Here you keep them together.

- <i class="i-tag"></i> **Where:** in the menu, under **Catalogue**, select **Brands**.
- <i class="i-users"></i> **Who can use it:** admins who can see brands. Changing them needs a permission. Brands are shared by all markets.

![The Brands list with the tabs Active and Proposed, and the products, spellings and origin of each brand](../../../../assets/admin/daily/brands.webp)

## Decide on a proposed brand

1. Open the tab **Proposed**. The column **Similar** names the closest brand that exists.
2. Open the brand. If the card **Similar brands** shows the same one, select **Use this brand…**. The proposal joins it.
3. If the brand is new, go back to the list, open the menu of its row and select **Approve…**. Its page goes live.
4. If it is no brand, select **Turn down…** and give a reason. The ready reasons are **Already listed**, **Not a brand name** and **Not enough detail**. The store reads it.

## Fill the page of a brand

![The page of a brand with its tabs, a preview of the site and the status](../../../../assets/admin/daily/brand.webp)

The card **Ready for the site** shows what is missing.

- <i class="i-file"></i> **Details**: name, short description and country of origin.
- <i class="i-image"></i> **Logo & header**: PNG, JPG or WebP. The logo needs a short description for people who cannot see it. In the header, choose the point that stays in view on a phone.
- <i class="i-globe"></i> **Translations**: the short description in each language.
- <i class="i-search"></i> **Search (SEO)**: the texts for search engines. Leave them empty for the automatic ones.
- <i class="i-tag"></i> **Spellings**: other ways to write the name. A product with such a spelling is linked to the brand by itself.

**Save changes** saves all tabs at once. To make a brand yourself, select **New brand…** in the list. It is live at once.

## Clean up the names

- <i class="i-link"></i> **Unlinked names** lists brand names that stores typed and that match nothing. In the menu of a row, select **Link to brand…**, **Create brand…** or **Ignore**.
- <i class="i-copy"></i> **Duplicates** lists brands that look like one. Select **Merge…**, or **Not the same**.

![Unlinked brand names with the number of products, and the menu to link each one](../../../../assets/admin/daily/brands-unlinked.webp)

## Merge and archive

**Merge into…** moves the products of one brand to another. The old name stays as a spelling, and the old page leads to the new one. You can undo it for 30 days, with **Undo** on the page of either brand.

**Archive…** takes a brand off the site. If it has products, choose what happens to them: move them to another brand, or leave them without one. **Restore…** brings the brand back, but not its products by themselves.

## Example

A store proposes "Al-Noor Foods". **Similar** shows "Al Noor". Both logos on the packs are the same. You select **Use this brand…** on the page of the proposal. Its 6 products now stand under "Al Noor", and "Al-Noor Foods" is a spelling. The next store that types it is linked by itself.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "This brand was merged. Undo its merge to bring it back." | A merged brand cannot be restored | Select **Undo** on the brand it went to |
| "The 30 days to undo this merge are over." | The time has passed | Remove the old name from the **Spellings** of the other brand and save. Then make the brand again, and link the names |
| "… is now a spelling of …" | Another brand has this name now | Remove the spelling there first |
| "Save or discard your changes first." | The page has changes that are not saved | Save or discard them |
