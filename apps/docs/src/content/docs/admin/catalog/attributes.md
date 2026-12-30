---
title: Attributes
description: Decide which details a product can have, such as weight, colour or allergens, and which are missing.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - admin:/catalog/attributes
  - admin:/catalog/attributes/[attributeId]
sources:
  - apps/admin/messages/en.json#attributes
---

An **attribute** is one detail of a product: weight, colour, country of origin, allergens. Stores fill it in, buyers read it on the page of the product, and some attributes are filters in the shop.

- <i class="i-sliders"></i> **Where:** in the menu, under **Catalogue**, select **Attributes**.
- <i class="i-users"></i> **Who can use it:** admins who can see attributes. Changing them needs a permission.

![The list of attributes with their type, status and the number of products that use them](../../../../assets/admin/daily/attributes.webp)

## Add an attribute

1. Select **Add attribute**.
2. Choose what kind of value it holds: a text, a number, yes or no, a date, a choice from a list, or a number with a unit.
3. Select **Next**, and type the name. If it is a choice, type one value per line.
4. Select **Add as draft**. Stores do not see it yet.
5. Put it in an [attribute set](/admin/catalog/attribute-sets/), so that the right products get it.
6. Open the attribute and select **Publish**. It cannot go back to draft after that.

## The settings that matter

![The page of one attribute with its values and settings](../../../../assets/admin/daily/attribute.webp)

| Setting | What it does |
| --- | --- |
| **Shown on the product page** | Buyers can read it |
| **Can be a filter** | It can be used as a filter on the page of a category |
| **Variant option** | Products can come in versions that differ by it, such as size. Fixed once it is published |
| **Material** | When a store changes this value, the certificates of the product are checked again. Think of "Ingredients" |

To switch **Material** off, a second admin has to agree, because a safety check ends with it. The request waits under the tab **Waiting for you** of your colleague.

## Values of a list

A saved value is never deleted, because products carry it. Switch **Active** off, and stores can no longer choose it. If two values mean the same, such as "Grey" and "Gray", select **Merge values**. Products keep what they have, and buyers see one word.

## Products with missing details

The tab **Missing details** shows live products that lack something that is now required. They stay on sale. Before the next change, the store has to fill it in.

![Products that miss required details: three are ticked, and the menu Bulk action shows Email sellers](../../../../assets/admin/daily/missing-details.webp)

1. Tick the products.
2. Open **Bulk action** and select **Email sellers…**.
3. Read who gets an email, and send it. Each store gets one email with its own products. The panel does not write to a store about the same product again for some days.

## Example

You make "Country of origin" required for cheese. **Missing details** shows 23 products of 6 stores. You tick them all and email the 6 stores. Three days later 4 products are left, and you call that one store.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "A name or value names a certification, such as halal. Edit it before publishing." | Certificates are never an attribute | Use another word, or a [certificate type](/admin/sellers/certificate-types/) |
| "Fixed once the attribute is published." | A change would break existing products | Make a new attribute |
| "A different administrator must confirm your request." | It is a change that two people decide | Tell a colleague |
| Buyers do not see the attribute in one language | The name is missing in this language | Add it under **Text in …** |
