---
title: Languages
description: In which languages the buyer site speaks, how a buyer chooses one, and what always stays as it was written.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - web:/account/settings
sources:
  - apps/api/src/modules/catalog/domain/food-vocabulary.ts
  - apps/api/src/modules/catalog/domain/published-specifications.ts
  - apps/api/src/modules/catalog/domain/search-filters.ts
  - apps/web/src/i18n/**
  - apps/web/src/shell/language-picker.tsx
  - docs/modules/languages/notes.md
  - docs/modules/storefront/appearance.md
---

The buyer site can speak English and twelve other languages. A new site starts in English, Persian, Arabic, Chinese and Hindi. Another language opens for buyers when it is translated, checked and published in the admin panel.

- <i class="i-globe"></i> **Where on the site:** **Language** in the account settings, and a list in the header. An admin can hide the list.
- <i class="i-users"></i> **Who can choose:** a buyer with an account. A guest only when the list in the header is on.

The two places are not there while only English is published.

## How the site decides

1. A logged-in buyer sees the language of the account, also in emails.
2. A guest sees the language chosen in the header, kept in a cookie.
3. Everybody else, and every search engine, sees English.

If a language is turned off, its buyers see English again and a short notice says so. A single text that is not translated shows in English.

## What is translated

| Translated | Stays as it was written |
| --- | --- |
| Buttons, menus, messages, emails | Names of stores and addresses |
| Information pages, menus, sliders | The text of a product label, such as ingredients and allergens |
| Names of categories | What buyers write in reviews |
| Names and values of attributes, such as **Country of origin** and **Storage**, on the product page and in the filters | The name and the description of a product |
| | The name of a chosen option in the cart, in orders and in emails |
| | The titles of the food filters, **Diet** and **Free from** |
| | Terms, Privacy and the other legal pages: always English |

Names of allergens and diets show the translated word and the English word together, for example "شیر / Milk". A wrong word there can hurt somebody, and the pack uses the English one.

For Arabic and Persian the whole page turns: the menu stands on the right. Prices, order numbers and phone numbers keep their direction. Digits and dates are written in the same way in every language.

## Look at a language before buyers do

In the admin panel open **Settings**, **Languages**, choose the language and select **Preview on site**. See [Previews](/buyer-site/content/previews/). How to correct a text: [Translations](/admin/content/translations/).

## Example

German is a draft. Aisha opens the preview and goes from the home page to checkout. On the button in the cart one word is cut off. She corrects it under **Translations**, loads the page again, and the word fits. No buyer has seen any of this.
