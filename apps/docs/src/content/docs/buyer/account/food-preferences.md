---
title: Food preferences
description: Tell us which allergens and foods you avoid, and see it while you shop.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - web:/account/food-preferences
offByDefault:
  switch: Show diet and allergen data to buyers
  where: Admin panel, Settings, Food data
  before:
    - The food facts of the products are complete enough and were checked
    - The limits of Low sugar, Low salt and Low carb were compared with the food standards of the country
sources:
  - apps/web/messages/en.json#account.food
  - apps/web/messages/en.json#product.food
  - apps/web/messages/en.json#cart.food
  - apps/web/src/account/food-preferences.tsx
  - apps/web/src/product/food-match-line.tsx
---

Save the allergens you avoid and the diets you follow. The shop then points out products that do not suit you, on the product page and in your cart.

- <i class="i-list-checks"></i> **Where:** in your account, open **Settings**, then **Food preferences** under **Privacy and data**.
- <i class="i-users"></i> **Who can use it:** you, when you are logged in. Sellers never see your choices.

:::danger[Always read the label on the pack]
The information comes from the seller, and a recipe can change. It is a guide, not medical advice. If an allergy is dangerous for you, trust only the label.
:::

## Save your preferences

1. For each allergen choose a level:
   - **No:** we say nothing about it.
   - **Avoid:** we point out products that contain it.
   - **Allergy:** we also point out products that may contain traces of it.
2. Choose your **Diets**, for example **Low sugar**.
3. Tick the box that lets us keep your preferences and use them while you shop here, also when you ask the shopping assistant to plan a basket. Without it nothing is saved.
4. Select **Save food preferences**.

If you use the shop in another language, each allergen, and each diet a store declares, also shows its English name, for example "شیر / Milk", so you can find the word on the pack.

## What you see while you shop

- <i class="i-check"></i> **It seems to suit you:** the product page says "Matches your food preferences" and "Check the label." It compares only what the seller recorded, so read the label every time.
- <i class="i-alert-triangle"></i> **It does not suit you:** the page says, for example, "Contains peanuts, which you marked as an allergy."
- <i class="i-help"></i> **We do not know:** the seller did not record the allergens, or we are still checking them. Read the label.
- <i class="i-receipt"></i> **In your cart:** a line counts the items that do not suit you. You can still buy them, for example for somebody else.

## When the assistant plans a basket

The [Shopping assistant](/buyer/more/shopping-assistant/) can plan a basket from your shopping list. If Mondapac has also opened the food filter for baskets, it uses your saved preferences when you are logged in: it leaves out products that do not fit, and products without complete food information. The basket then says **Filtered for your food needs**. **If you do not see these words, your preferences were not used.**

Did you save your preferences before the box named the assistant? Then, while the food filter is open, the assistant plans no basket for you until you open **Food preferences**, read the new wording, tick the box and save again. The notes on the product page and in your cart work as before.

## Tell us about a mistake

On the product page, open the food details and select **Report a mistake**. Choose what is wrong and select **Send report**. Until our team has checked it with the seller, the product shows no diet labels and no "free from" claims.

## Change or delete them

Change a level and save again at any time. **Delete my food preferences** removes all of them at once.

## Example

Alex's child is allergic to peanuts. Alex sets **Peanuts** to **Allergy**. A box of dates says "May contain peanuts, which you marked as an allergy." Alex takes other dates, and still reads the label when they arrive.
