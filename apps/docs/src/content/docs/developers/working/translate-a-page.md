---
title: Translate a page
description: Where the Persian pages live, how to write one, and how to see which one is behind the English.
reviewed: 2026-12-31
sources:
  - apps/docs/scripts/translations.mjs
  - apps/docs/scripts/lib/translations.mjs
  - apps/docs/src/i18n.mjs
---

The guides are written in English first. A translation is a second file with the same name, in the folder of its language: the Persian page of `seller/sales/orders.md` is `fa/seller/sales/orders.md`. A page without a translation shows the English text inside the Persian menu.

The guides for sellers, buyers and the team, and the pages about the buyer site, are translated. The pages for developers and the API reference stay in English.

## When you change an English page

You do not have to translate. The Persian page then says at its top that the English one has changed, with a link to it, and `pnpm test` names it without failing. If you can, correct the Persian page in the same pull request.

Two things do stop the check, because the Persian page would say something false:

- You remove or add `offByDefault` on one of the two pages only.
- You move or delete the English page and leave the Persian one.

## Write or correct a translation

1. See what is missing or behind:

   ```bash
   pnpm --filter @mondapac/docs translations
   ```

2. Write the file. At its top stand only `title`, `description`, `sidebar` as in the English page, and `offByDefault` in the language of the page. `reviewed`, `sources` and `covers` stay on the English page.
3. Write down which English text you translated:

   ```bash
   pnpm --filter @mondapac/docs translations --mark src/content/docs/fa/seller/sales/orders.md
   ```

   This puts a fingerprint in the field `english`. Do it only after you compared the two pages: it says that they agree.

4. Run `pnpm --filter @mondapac/docs test`. It compares the number of headings, steps, rows and points, and the pictures, icons and links.

## The words

- Use the name that the panel or the site shows in that language, not a translation of your own. They are in `config/language-seed/texts/fa.*.json`, and the terms are in `packages/translation-kit/glossary/fa.json`.
- Use the polite form and short sentences. Digits stay 0 to 9. Names such as Mondapac, Google and Stripe stay in Latin letters.
- Never add a claim, such as halal or organic, that the English page does not have.
- A link to another page starts with the language: `/fa/buyer/more/points/`.
- The pictures are the English ones for now, and a line at the end of the page says so.

A new name in the menu gets its Persian name in `apps/docs/src/nav/fa.mjs`.
