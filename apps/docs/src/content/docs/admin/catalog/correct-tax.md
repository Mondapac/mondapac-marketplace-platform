---
title: Correct the tax of products
description: Give one product, or many at once, the right tax category, and tell the sellers.
reviewed: 2026-12-31
sources:
  - apps/admin/messages/en.json#catalog.products.correct-tax
  - apps/admin/src/catalog/products-correct-tax-dialog.tsx
  - apps/api/src/modules/catalog/domain/product-tax-correction.ts
---

The tax category of a product decides the GST on it. When a seller's product has the wrong one, you can correct it yourself. The seller gets an email.

- <i class="i-package"></i> **Where:** in the menu of the admin panel, under **Catalogue**, select **Products**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators, and admins with a role that has **Override** under **Tax category**. You also need two-step verification.

To let another admin do it, a Platform Administrator opens **Settings**, then **Roles & permissions**, and selects **New role** or edits a custom role. Under **Tax category**, tick **Override**. The other default roles from Mondapac do not have it and cannot be changed.

## Correct one product or many

1. For one product, open the **Actions** menu of its row and select **Correct tax…**. For many, tick up to 200 products and select **Bulk action**, then **Correct tax…**.
2. Choose the **New tax category**. **Same as the product's category** gives each product the tax category its own category gives. Or choose one tax category for all of them.
3. Write the **Reason**, 10 to 500 characters. The seller reads it, so leave out personal details.
4. Select **Continue**. Nothing has changed yet. You see how many products change, which ones are left out and why, and how many sellers get an email.
5. Select **Correct tax** and enter your two-step code.
6. Wait until all products are handled, or close the window. The correction goes on without you.

You have 30 minutes between **Continue** and your code. After that, select **Continue** again.

To find the products that need it, filter the list by **Tax** and choose **Differs from category**.

## What happens

| What | Result |
| --- | --- |
| The product | A new version goes live at once. Only the tax category is different |
| Orders | The new tax category counts from the next order. Orders already placed do not change |
| The seller | Gets one email for all their products in this correction. The reason is in the **History** of each product |
| A change that waits for review | The seller must submit it again, because the product has a new version |
| A product that now differs from its category | Is recorded as an accepted difference, with your reason |

You cannot undo a correction. To go back, correct the product again. The seller gets another email.

## Example

You have ten products in **Tea**. Nine are **Taxable** and one is **GST-free** already. The category gives **GST-free**. You tick all ten and choose **Same as the product's category**. The summary says "9 products: from Taxable to GST-free" and "1 product is left out: 1 already in this tax category". Four sellers own the nine products, so four emails go out.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Correct tax…** is not in the menu | Your role may not do it, or the product is not published or belongs to Mondapac | Ask a Platform Administrator. Change a Mondapac product on its own page |
| "Not available with Select all" | You selected every product in the filter | Tick the products instead, up to 200 |
| "None of these products can be corrected" | They have the tax category already, or their category gives none | Read the reasons below the message, and choose another tax category |
| "changed since you confirmed" | The product got a new version in the meantime | Select the same products again. The ones already corrected are left out |
| "could not be corrected" | Something else held the product each time we tried | Select the same products again. The ones already corrected are left out |
| "The summary is out of date" | More than 30 minutes passed, or it was used already | Select **Continue** again |
