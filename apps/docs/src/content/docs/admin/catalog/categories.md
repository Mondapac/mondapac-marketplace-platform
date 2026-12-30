---
title: Categories
description: Keep the tree in which buyers browse, and decide on the shelves that stores ask for.
reviewed: 2026-12-30
sidebar:
  order: 4
covers:
  - admin:/catalog/categories
  - admin:/catalog/categories/[id]
  - admin:/catalog/categories/import
sources:
  - apps/admin/messages/en.json#categories
---

Buyers browse the shop by category. A category also decides more than its name says: the tax a new product starts with, the details a store must fill in, the filters buyers see, and a minimum age.

- <i class="i-layout"></i> **Where:** in the menu, under **Catalogue**, select **Categories**.
- <i class="i-users"></i> **Who can use it:** admins who can see categories. Changing them needs a permission. Changing the tax needs one more.

![The category tree on the left, and a short summary of the chosen category on the right](../../../../assets/admin/daily/categories.webp)

## Find your way in the tree

Select a category to see its summary: the number of products and offers, and what is still missing under **To finish**. Select **Edit category** to open its page.

![The page of a category with the tabs Details, Attributes and filters, Product rules, Products and History](../../../../assets/admin/daily/category.webp)

- <i class="i-file"></i> **Details**: name and description in each language, image, texts for search engines, and whether it stands in the menu.
- <i class="i-list-checks"></i> **Attributes and filters**: the details that products carry, and the filters buyers get.
- <i class="i-receipt"></i> **Product rules**: tax, minimum age, and the allergens a store starts with.
- <i class="i-package"></i> **Products**: what a change would reach.
- <i class="i-clock"></i> **History**: who changed what.

## Add a category

1. Select **Add category**. For one below another, open the parent and select **Add subcategory**.
2. Type the **Name** and the **URL name**, for example `dried-fruit`. Buyers see it in the address of the page.
3. Select **Add category**. It starts hidden.
4. Finish the names, the image and the attribute set.
5. Switch on **Shown to buyers**.

**Move up** and **Move down** change the order, or drag the row.

## Move, merge or archive

These are under **More actions** on the page. The first four show what they reach, and ask for a reason.

| Action | What happens |
| --- | --- |
| <i class="i-chevron-right"></i> **Move to another parent…** | It moves with all that is below it |
| <i class="i-package"></i> **Move its products…** | The products that sit directly in it go to another category. Each store gets an email |
| <i class="i-link"></i> **Merge into another category…** | Its subcategories and products go to the other one, and this category ends |
| <i class="i-inbox"></i> **Archive…** | It leaves the catalogue, and cannot be restored. Move its subcategories first, and products that have no other category |
| <i class="i-pencil"></i> **Change URL name…** | The old address still works and leads to the new one |

If you only want buyers not to see it, switch off **Shown to buyers**. Its products stay on sale, and you can switch it on again.

Some changes wait until a second admin approves them under [System requests](/admin/inbox/system-requests/). The window tells you.

## Import categories

Select **Import and export** to change many names and texts from a file. Start from an export of the tree. The check shows for each row whether it is **Create**, **Update** or **Unchanged**. Then select **Apply import**. New categories start hidden. A file cannot move a category.

## Shelves that stores ask for

The tab **Category proposals** holds the wishes of stores. A shelf is a way for one store to group its own offers in its own shop.

1. Open the <i class="i-more-horizontal"></i> menu of a row.
2. Select **Approve…** to give the store its shelf. The category tree does not change.
3. Or select **Reject…** and choose a reason, such as **Already exists** or **Too narrow**. The store sees it.

**Seller's shelves…** shows all shelves of the store. If a shelf is good for everybody, select **Promote…** to make a real category from it. The shelf closes, and the store's offers lose it. The new category starts hidden, and no product moves into it by itself. **Merge…** closes the shelf in favour of a category that exists. The offers lose the shelf here too, and this cannot be undone.

## Example

Kedron Family Butchers asks for the shelf "BBQ packs". It helps its own customers, so you approve it. Later three other butchers ask for the same. You promote the shelf to a category under Meat and give it an image. When products are in it, you switch on **Shown to buyers**.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Add a name in … before this category can be shown." | A language of the shop has no name yet | Type the name in this language |
| "Show … first." | The parent is hidden | Show the parent, then this one |
| "Too deep." | The tree allows only a few levels | Choose a higher parent |
| "Your role can't change category tax, so you can't make this move." | The new place has another tax | Ask an admin who may change tax |
| "This URL name is used or was used by another category." | Addresses are kept free for a year | Choose another URL name |
