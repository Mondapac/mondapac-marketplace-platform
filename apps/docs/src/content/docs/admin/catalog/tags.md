---
title: Tags
description: Keep the list of shopping themes such as Ramadan or BBQ, and answer stores that ask for a new one.
reviewed: 2026-12-30
sidebar:
  order: 9
covers:
  - admin:/catalog/tags
  - admin:/catalog/tags/suggestions
sources:
  - apps/admin/messages/en.json#tags
---

A **tag** is a theme that runs across categories, such as "Ramadan", "BBQ" or "Lunch box". Stores choose tags for their products, and buyers find the products by these words in the search.

- <i class="i-star"></i> **Where:** in the menu, under **Catalogue**, select **Tags**.
- <i class="i-users"></i> **Who can use it:** admins who can see tags. Answering suggestions needs a permission of its own.

![The list of tags with their group, synonyms and status](../../../../assets/admin/daily/tags.webp)

## Make a tag

1. Select **New tag**.
2. Type the name. Add other languages with **Add language**.
3. Choose the **Group**: **Occasion**, **Cuisine** or **Use**.
4. Add **Synonyms**: other words that buyers type, such as "barbecue" for BBQ.
5. Select **Create tag**.

To end a tag, select **Edit…** in the menu of its row, switch **Active** off and select **Save**. Stores can no longer choose it, and buyers no longer find products by its words. Products that have it keep it.

:::caution[A tag is not a certificate]
A tag can never be "halal", "organic" or another certified word. The panel refuses it.
:::

## Answer suggestions

The tab **Suggestions** holds the tags that stores ask for.

![Tag suggestions with the words of the store, the product and the seller](../../../../assets/admin/daily/tag-suggestions.webp)

Open the <i class="i-more-horizontal"></i> menu of a row:

- <i class="i-plus"></i> **Approve…** makes a new tag. Check the name and choose the group. The product of the store does not change. The store adds the tag itself.
- <i class="i-link"></i> **Map to existing tag…** tells the store which tag to use instead.
- <i class="i-x"></i> **Reject…** closes the suggestion. Write a reason that helps.

The store gets an email each time.

## Example

A store suggests "Eid gifts". You have "Eid", but gifts are something else: sweets in a box, not flour. You approve it in the group **Occasion**. Then you open the new tag and add the synonym "Eid presents".

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "A tag with this name, slug or synonym already exists." | The word is taken | Use **Map to existing tag…** |
| "A tag name cannot claim a certification such as halal or organic." | See the note above | Change the name, or reject |
| "Someone else changed that tag." | A colleague was faster | Read the list again, then make your change |
