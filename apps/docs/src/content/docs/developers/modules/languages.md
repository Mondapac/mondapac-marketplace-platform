---
title: languages
description: The languages of a Market and the translation of every text.
reviewed: 2026-12-30
covers:
  - module:languages
sources:
  - apps/api/src/modules/languages/domain/translation.ts
  - apps/api/src/modules/languages/domain/market-language.ts
  - apps/api/src/modules/languages/domain/surfaces.ts
---

English texts are in the code. `languages` keeps their translations and decides which languages people can choose. How texts get into the code is on [Texts and translations](/developers/apps/texts/).

## Main ideas

- <i class="i-globe"></i> **Language.** Draft, published or turned off. A draft is only seen in a preview.
- <i class="i-layout"></i> **Surface.** Where a language is shown: the site, the seller panel or the admin panel. Each is published on its own.
- <i class="i-key"></i> **Key.** The name of one text, such as `checkout.pay`. The list is made at every build.
- <i class="i-pencil"></i> **Translation.** Draft, reviewed, needs approval, changed, or no longer used. "Changed" means that the English is new and the translation is old.
- <i class="i-check"></i> **Gate.** What must be done before a language goes live. The check by a native reader is shown but not required.

## What talks to it

- The [site](/api/reference/languages/site/) and both panels fetch the texts of a language as one list with a version. If it cannot be read, they show English.
- The [admin panel](/api/reference/languages/admin/) under **CMS › Translations** and **Settings › Languages**.

## Work in the background

A job compares the keys of the new release with the database once a day, and at the first start after a release.

A second job, every five minutes, loads the languages a Market starts with from `config/language-seed`: texts that the database does not have, through the same checks as a save, and it publishes each language once through its gate. A person's texts and choices stay. When you change English texts, run `scripts/translation/language-seed.mjs missing` before the release: a new installation publishes a language only when nothing is missing.

## Example

The button "Pay" becomes "Pay now". After the release the job sees that the English changed, and marks the Persian text as changed. Buyers see the English "Pay now" until a translator writes the new Persian text. The checks pass, and some seconds later it is on the site. A text with a sensitive word would wait for a second person first.

## When you change it

- Never build a sentence from pieces in the code. The order of words differs between languages.
- A place such as `{count}` must be in every translation. Saving checks it.
- AI may draft every text. Legal words, claims, certificates and doubtful texts get the flag "Needs human review" (`needsHumanReview` in the translation kit). The flag never blocks anything.
- The names of categories, attributes, values, tags and certificates have no draft. Their flag is kept beside them, for the words it was set on, and goes away when the words change (`FIXED_TEXT_FLAGS`).

## If something goes wrong

| You see | Look at |
| --- | --- |
| A text is English in a translated page | The key has no translation, its English changed, or it waits for approval |
| A new key is not in the list | The job has not run since the release |
