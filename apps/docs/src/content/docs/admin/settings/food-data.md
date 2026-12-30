---
title: Food data
description: Show diet and allergen facts to buyers, set how sellers enter them, and set the limits of the low labels.
reviewed: 2026-12-30
offByDefault:
  switch: Show diet and allergen data to buyers
  where: Settings, Food data
  before:
    - The food facts of the products are complete enough and were checked
    - The limits of Low sugar, Low salt and Low carb were compared with the food standards of the country
covers:
  - admin:/settings/food-data
sources:
  - apps/admin/messages/en.json#food-data-settings
  - apps/admin/src/food-data-settings/**
---

Sellers record food facts such as allergens, sugar and salt. Here you decide whether buyers see them, and how sellers enter them.

- <i class="i-clipboard"></i> **Where:** open **Settings**, then **Food data** under **Food & diet**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.food-data.view`. To change it, it needs `settings.food-data.manage` and a two-step code.

![The Food data settings with the switch for buyers, the ways to enter data and the limits](../../../../assets/admin/rest/food-data.webp)

## Show the facts to buyers

**Show diet and allergen data to buyers** is off at the start. When it is on:

- product pages show allergens and diets
- buyers can filter a category by them
- the page **Food preferences** is in the account of the buyer

**Wrong allergen data can hurt somebody.** Turn it on only when the facts of the products are complete and reviewed.

## How sellers enter facts

Sellers can always type them. **Read from label photo** lets AI read the label, and the seller checks every value. It also needs the AI switch in [AI Gateway](/admin/settings/ai-gateway/). **Barcode lookup** is not available yet.

## The limits of the labels

**Low sugar**, **Low salt** and **Low carb** show only on a product at or under the value here, for 100 g or 100 mL. Compare the values with the official food standards of the country before you show the facts to buyers.

**Coverage needed to offer a Free from filter** is the share of the products of a category that need a complete allergen statement. Below it, buyers do not get the filter, because it would miss products.

## Texts for buyers

You can change the English texts that a buyer with saved preferences sees on the product page and in the cart. Keep the advice to check the label. An empty field uses the text of the site.

## Example

In the category Bread, 82 of 100 products have a complete statement. The coverage is set to 90%. Buyers see the allergens of each product, but not yet the filter **Free from gluten**. When 90 products are complete, the filter appears by itself.
