---
title: Commission by category
description: Take more or less commission on the products of one category, and choose the day it starts.
reviewed: 2026-12-30
covers:
  - admin:/settings/commission-payouts/categories
sources:
  - apps/admin/messages/en.json#commission-settings.categories
  - apps/admin/src/commission-settings/categories-panel.tsx
  - apps/admin/src/commission-settings/category-dialogs.tsx
  - apps/admin/src/commission-settings/category-values.ts
  - apps/api/src/modules/commission-payouts/domain/category-difference.ts
  - apps/api/src/modules/commission-payouts/domain/offer-category.ts
  - apps/admin/src/categories/commission-effect.tsx
---

Some products leave a seller very little, others a lot. On this page you give a category a **difference**: points that are added to the general rate or taken off it. With a general rate of 15%, 3 points lower makes 12% for every product of the category.

- <i class="i-layout"></i> **Where:** open **Settings**, then **Commission and payouts**. In the table **Other rates in use**, select **Commission by category**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. Every change needs a reason and a two-step code. A role with **Commission settings: view** can read the page.

At the start no category has a difference, and every category costs the same.

## Which commission counts

1. A seller with **its own rate** pays that rate in every category. A difference never changes it.
2. For every other seller, the **main category** of the product counts. When it has no difference, the nearest category above it does.
3. When none of them has one, the general rate counts.

Differences are never added together. If **Pantry** is 2 points lower and **Pantry > Dates** is 1 point higher, dates cost 1 point more than the general rate.

The points stay when the general rate changes. If the general rate goes from 15% to 16%, a category with 3 points lower goes from 12% to 13%. The result is never below 0% or above 30%, and the window tells you when your points go past that.

## Give a category a difference

1. Select **Add category** and choose the category. You can search for it.
2. Choose **Higher than the general rate** or **Lower than the general rate**, and write the points, for example 2.5.
3. Choose the start: **As soon as allowed**, or a day.
4. Select **Check change**. You see what sellers pay from the start, how many sellers it is for, and how many categories below change with it. Nothing is saved yet.
5. Write a reason. Only admins see it. Select **Schedule** and enter your two-step code.

To change it later, select **Change** in its row. There you can also choose:

- **The general rate, whatever the category above has:** for a category that should not follow the one above it.
- **No difference of its own:** the category follows the one above it again. At the top of the tree that is the general rate.

## When it starts, and what sellers are told

| The change | It can start | Sellers are told |
| --- | --- | --- |
| A higher commission | 30 days after you schedule it | By email and in their panel, when you schedule it |
| A lower commission | 3 days after you schedule it | In their panel, when it starts |
| The same commission as before | At once, within 2 minutes | Not told |

Every seller without a rate of its own is told, also one that sells nothing in the category today. An order keeps the commission it was placed with.

## Cancel a change

Select **View** in the row, then **Cancel change…**. Write a reason and enter your code. This works until 2 minutes before the start. Sellers who were told get an email and a notice that it is cancelled. **History** shows every change, who made it, and why.

## When products move to another category

Moving a product, moving or joining categories, and importing a category tree can put products in a category with another commission. The move itself always happens at once.

| The commission in the new category | What happens |
| --- | --- |
| Lower | New orders pay it at once. Sellers are not told |
| Higher | Sellers get an email and a notice within about an hour. New orders pay the higher rate from the first midnight that is at least 30 days later. Until then they pay the old one |

- The windows **Move to another parent**, **Merge into another category** and **Move products** show the commission before and after, if your role can see the commission.
- If you move the products back before the start, the higher rate never comes, and the seller is told that it is cancelled.
- A seller with its own rate is not told, because nothing changes for it.
- A seller that chooses another category for its own product pays the commission of that category at once.
- After its main category is archived, a product never pays more than it did, or than the general rate, until it has a new category.

## Example

Fresh meat has thin margins. On 30 December you add **Meat and poultry**, 3 points lower, with a start on 5 January. The window says "12% instead of 15%" and that 4 categories below it change with it. An order with lamb placed on 4 January pays 15%, one placed on 5 January pays 12%. Rice in the same order still pays 15%.

You move 12 products of one seller from **Dates**, at 12%, to **Sweets**, at 18%, on 10 January. The seller gets one email. Orders until 9 February pay 12%, orders from 10 February pay 18%.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "A change of “Pantry” already waits, and this one depends on it" | A change of the same category, or of one above or below it, has not started yet | Cancel that one first, or wait until it starts |
| "2 sellers have a planned change that would get too little notice…" | A seller goes back to the general rate soon, and would then pay more in this category than was checked | Cancel the change on the seller's page, under **Money**, or wait until it starts |
| "This category is no longer in use" | It was archived or joined with another one | Choose the category that took its place |
| **Not in use** beside a category in the list | The same. Its difference counts for no product | Select **Change** and take the difference away. It can start at once |
