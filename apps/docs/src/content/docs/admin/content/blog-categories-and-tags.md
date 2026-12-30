---
title: Blog categories and tags
description: Order the categories of the blog, hide or merge one, and clean up tags.
reviewed: 2026-12-30
sidebar:
  order: 11
covers:
  - admin:/content/blog/taxonomy
sources:
  - apps/admin/messages/en.json#blog
  - apps/admin/src/blog/**
---

Every post has one category and can have some tags. Here you keep both lists tidy.

- <i class="i-layout"></i> **Where:** open **CMS**, then **Blog**, and select **Categories and tags**.
- <i class="i-users"></i> **Who can use it:** to change them, the role needs `blog.taxonomy.edit`.

![The categories of the blog with their posts and the switch Shown on site](../../../../assets/admin/rest/blog-categories.webp)

## Categories

Categories have two levels: a category and its subcategories.

- **Add one:** select **Add category**. Enter the name in each language and its web address.
- **Change the order:** drag a row. Drag it to the right onto another category to put it under that one. On a phone, use **Move up**, **Move down** and **Move under…** in the menu of the row.
- **Hide one:** turn **Shown on site** off. It saves at once and offers **Undo**. Its subcategories are hidden too.
- **Merge one into another:** select **Merge into…**. Its posts move to the other category, and its address leads there. **Undo merge…** takes it back.

You can delete only a category that no post has ever used. Merge or archive the others.

## Tags

Writers add tags to their posts, so there are soon many of them. Select a tag to see its details beside the list.

If two tags mean the same, tick both, choose **Merge** and keep one. The posts of the other show under it. You can delete only a tag that no post has ever used.

## Example

Writers made the tags "date", "dates" and "Dates (fruit)". Sara ticks all three, chooses **Merge** and keeps "dates". Buyers who open an old address of one of the others arrive at "dates".

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "A post uses it, so it can't be deleted." | The category has posts | Merge or archive it |
| "It has subcategories, so it can't go under another category." | There are only two levels | Move its subcategories first |
| "That web address is already used." | Another category or tag has it | Choose another address |
