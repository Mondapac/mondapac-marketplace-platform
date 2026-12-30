---
title: Variants
description: Decide how buyers choose a size or colour, find variants with gaps, and answer size requests.
reviewed: 2026-12-30
sidebar:
  order: 7
covers:
  - admin:/catalog/variants
sources:
  - apps/admin/messages/en.json#variants
---

A **variant** is one version of a product, such as "500 g" or "Blue, large". Stores sell variants, and each has its own price, stock and barcode.

- <i class="i-columns"></i> **Where:** in the menu, under **Catalogue**, select **Variants**.
- <i class="i-users"></i> **Who can use it:** admins who can see variants. To answer requests or change a type, your role needs the permission for it.

![The tab Variant types with the choice Buttons, Swatches or Dropdown](../../../../assets/admin/daily/variants.webp)

## How buyers choose

1. On the tab **Variant types**, select a type, for example "Pack size".
2. Under **How buyers choose**, take **Buttons** for a few options, **Swatches** for colours, or **Dropdown** for many options.
3. Under **Option order**, choose for example **By size**, so that 250 g comes before 1 kg.
4. Select **Save changes**.

The names of the options are changed in [Attributes](/admin/catalog/attributes/).

## Find variants with gaps

The tab **Variants** lists all of them. Its views show what to repair:

- <i class="i-store"></i> **No seller selling**: nobody offers it now.
- <i class="i-tag"></i> **Missing GTIN** and **Duplicate GTIN**: the barcode is missing, or two variants share one.
- <i class="i-image"></i> **No image**: neither the variant nor its product has a photo.
- <i class="i-globe"></i> **Missing language**: a name is missing in a language of the shop.

## Answer a size request

A store can ask for a size that a platform product does not have yet. The request waits on the tab **Waiting for you**.

![Size requests of stores with the size they ask for and the sizes the product has](../../../../assets/admin/daily/size-requests.webp)

1. Compare **Requested size** with **Product has**.
2. Open the <i class="i-more-horizontal"></i> menu of the row.
3. Select **Approve…** if the size exists in real life. It is added to the draft of the product, and goes through the normal review before a store can sell it.
4. Select **Map to existing…** if the product already has it under another name.
5. Select **Decline…** and write a reason if there is no such pack.

The store gets an email in each case.

## Example

Taringa Fresh Produce asks for "2 kg" of a basmati rice that has 1 kg and 5 kg. You look at the maker's website: the 2 kg bag exists. You approve it, open the product, add the barcode and publish the new version.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "The product already has this size. Map the request to it." | It is there under another name | Use **Map to existing…** |
| "The product is not published, or no longer lists all its variants." | The product changed since the request | Publish it first, or decline |
| "The product already has the most variants it can have." | There is a limit for each product | Make a second product |
