---
title: Value and tag suggestions
description: Ask for a value or a tag that is missing from the lists of the product form.
reviewed: 2026-12-26
covers:
  - seller:/value-suggestions
  - seller:/value-suggestions/new
  - seller:/tag-suggestions
  - seller:/tag-suggestions/new
sources:
  - apps/seller/messages/en.json#catalog.suggestions
  - apps/seller/messages/en.json#catalog.tagSuggestions
  - apps/seller/src/catalog/own-suggestion-lists.tsx
---

When you fill in a product, you often choose from a list: a material, a country, an occasion. If the one you need is missing, ask for it. Mondapac adds it for everybody, or tells you which one to use instead.

- <i class="i-inbox"></i> **Where:** in the menu, under **Requests**, select **Value suggestions** or **Tag suggestions**. You can also start from the product form.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them change products.

![The Value suggestions page. Each row shows the value that was asked for, its field and product, and the answer](../../../../assets/seller/value-suggestions.webp)

## Which one do I need?

- <i class="i-inbox"></i> A **value** belongs to a field of the product, for example "Bamboo" in the field Material.
- <i class="i-tag"></i> A **tag** helps customers find the product, for example "Eid gifts". Tags are in the field **Tags** of the product.

## Suggest a value

1. In the product form, select **Suggest a value** under the field. Or open **Value suggestions** and select **Suggest a value**, then choose the product and the field.
2. Type the value in a few words, for example "Bamboo".
3. Select **Send suggestion**.
4. Leave the field empty until you have the answer. If the field is required, the product waits too.

## Suggest a tag

1. Look in the field **Tags** first. Search for other words with the same meaning.
2. If it is not there, select **Suggest one**, or open **Tag suggestions** and select **Suggest a tag**.
3. Choose the product, type the tag and select **Send suggestion**.

## What the answer means

| Answer                                                        | What it means                                       | What you do                                                 |
| ------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------- |
| <i class="i-clock"></i> **Waiting** or **Open**               | Nobody has decided yet                              | Wait                                                        |
| <i class="i-check"></i> **Added** or **Approved**             | It is on the list now                               | Open the product and choose it                              |
| <i class="i-link"></i> **Matched** or **Mapped**              | The list already has another word for it            | Open the product and choose the one that the answer names   |
| <i class="i-ban"></i> **Not added** or **Rejected**           | We do not add it. The reason is beside it           | Choose another one, or leave the field empty                |

We send you the answer by email. **An answer never changes your product.** You always choose the value or the tag yourself.

## Example: a bamboo cutting board

Hana adds a cutting board, and "Bamboo" is not in the field Material. She selects **Suggest a value**, types "Bamboo" and sends it. The next day an email says that it was added. She opens the product, chooses **Bamboo** and submits it for review.

## If something goes wrong

| You see                                                  | Why                                              | What to do                                                 |
| -------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------- |
| "That value is already on the list."                     | It is there, maybe with other capital letters    | Choose it in the product form                              |
| "You have reached the limit of … waiting suggestions."   | A limited number can wait at once                | Wait until one is decided                                  |
| "This product has no list field that takes suggestions." | The fields of this product are not lists         | Write it in the description, or contact Mondapac           |
| "Create a product first"                                 | A tag is suggested for one of your products      | [Add a product](/seller/catalogue/add-a-product/) first    |
