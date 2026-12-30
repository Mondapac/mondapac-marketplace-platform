---
title: Texts and translations
description: Where every word on a screen comes from, and how it gets into another language.
reviewed: 2026-12-30
sources:
  - apps/admin/src/i18n/route-texts.json
  - scripts/check-panel-messages.mjs
  - packages/translation-kit/package.json
  - docs/design/panel-messages.md
---

No text is written into a screen. It has a key and stands in a file, so that it can be translated and corrected in one place.

## Where texts are

| Text | Place |
| --- | --- |
| Buyer site | `apps/web/messages/en.json` |
| Admin and seller panel | `messages/en.json` of the app |
| Emails | In the API. See [Emails](/developers/apps/emails/) |
| Other languages | In the database, made under **Settings › Languages** |
| Names of products and stores | In the database, written by the sellers |

English is the first language and is always in code. If a text has no translation yet, a buyer sees the English one.

## Add a text

1. Write it in `en.json` under the section of your page:

   ```json
   "pickup": { "ready": "Ready since {time}", "count": "{count, plural, one {# order} other {# orders}}" }
   ```

2. Use it: `t('pickup.ready', { time })`.
3. For a panel, run this. It writes down which page needs which texts:

   ```bash
   node scripts/check-panel-messages.mjs --write
   ```

A panel page gets only its own texts, so it stays light. That is why the check needs to know them. If the check cannot see which section you use, write it in a comment: `// messages: sellers.address`.

## Write texts that can be translated

- A whole sentence is one text. Never put a sentence together from pieces: other languages have another order.
- Numbers, dates and money go through the format helpers, never into the text by hand.
- Use `plural` for "1 order, 2 orders". Some languages have more than two forms.
- Leave room. German is longer than English, and Persian and Arabic are written from right to left.
- Say left and right as "start" and "end" in styles.

## How a translation reaches the site

1. The build collects every key and its English text into one list.
2. When the new version starts, the module [`languages`](/developers/modules/languages/) compares it with the last one. A new key waits for a translation. A changed English text makes the old translation out of date.
3. A translator writes the text in the panel. Automatic checks look at the variables, the length and the words we may not use.
4. A normal text is on the site after some seconds. A sensitive text, for example about Halal, waits for a second person.

## Example

You change "Pay" to "Pay now". The Persian text is now out of date, and Persian buyers see "Pay now" in English until somebody translates it. So change a text on many pages only with a reason, and tell the translators.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The screen shows `pickup.ready` | First look whether the key is in `en.json`. If it is, the page does not send it: run the check above |
| `{time}` stands in the text | The code does not hand in the value |
| A new text is not in the panel for translators | Restart `pnpm dev`. The list is made at the start |
| Two languages are mixed on one page | Some texts have no translation yet |
