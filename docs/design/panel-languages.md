# Panel languages: direction, fonts, numbers and dates

Translation plan, PR 1.1 (25 Dec 2026). How the shared kit (`packages/ui`) behaves when a panel is
not in English. English panels look and behave as before. Which languages exist, their names and
their direction come from the language registry, never from a list in a component.

## Numbers, money, dates and times

One helper, `@mondapac/ui/format`, is the only place that formats. Give it the panel's locale: the
language, with the Market's region when it is known (`fa-AU`), so that a price keeps the Market's own
short sign (`$`, not `A$`).

| Rule                                                     | Example, in every language                  |
| -------------------------------------------------------- | ------------------------------------------- |
| Latin digits, comma for thousands, point for decimals    | `1,234,567.50`                              |
| Money from whole minor units, decimals of the currency   | `formatMoney({ amount, currency }, locale)` |
| Gregorian calendar, words in the language                | `25 دسامبر 2026`, `25 дек. 2026 г.`         |
| A value with a sign or symbol is isolated on an RTL page | `-$5.00`, `+12%`, `25+`                     |

- `numberFormat`, `dateFormat`, `relativeTimeFormat` and `listFormat` take the options of `Intl` and
  are cached. `formatNumber`, `formatPercent`, `formatMoney`, `formatDate`, `formatTime` and
  `formatDateTime` are the usual cases. Do not write `new Intl.NumberFormat(...)`,
  `toLocaleString` or next-intl's `useFormatter()` in a panel: they follow the language's own marks.
- Compact figures are the English short form in every language (`1.2M`); do not use the long form.
- These strings are for reading. Never put one in the value of a field or in a file: on a
  right-to-left page it can carry invisible direction marks.
- `ltr(text, locale)` keeps an order number, a SKU or a phone number whole inside a sentence;
  `isolate(text, locale)` does it for a name people typed. In markup use `<bdi>`,
  also for each half of a name beside a date (`Sara K. · 18 دسامبر 2026`).
- Numbers and dates inside translated texts (`{count, plural, other {# orders}}`, `{at, date}`)
  follow the same rules. next-intl has no setting for it, so `withPanelMessages` in each panel's
  `next.config.ts` puts `icu-messages.ts` in the place of its message formatter. Plural forms stay the
  language's own. After an upgrade of next-intl, `apps/admin/src/i18n/panel-messages.spec.ts` tells
  whether this still holds.

The buyer site follows the same rules through `apps/web/src/format`; it keeps the sign `A$`
(docs/modules/languages/notes.md, "The buyer site in twelve languages").

### In the seller and admin panels

- `src/shared/intl.ts` of each panel passes these on. `usePanelFormat()` (`shared/use-panel-format.ts`) stands in
  for next-intl's `useFormatter()`.
- Names kept per language in the data (categories, business activities, field labels) are read with
  `localizedEntry` (`@mondapac/ui/format`): the page's language, then English, then the first. What is
  typed per content locale keeps the Market's default locale; only names shown to the reader follow the page.
- A time zone's short name comes from the language when it has one, else from the Market's English
  (`AEST`): most languages have no short name for it.

- A sign added by hand goes inside the island: ``ltr(`−${formatMoney(...)}`, locale)``, never `−{formatMoney(...)}`.
- A list of names inside a sentence is `listText(names, locale)` (admin, `shared/intl.ts`), not `join(', ')`, and a label put inside
  a sentence is `midSentence(label, locale)`, not `toLowerCase()`: German writes its nouns with a capital.
- The other helpers of the admin's `shared/intl.ts`: `andText` ("a, b and c"), `partsText` for short facts on one line
  (`a · b`, a path with ` › `, a saved filter in words) and `languageLabel` for the name of a language. `partsText` keeps
  each part and the whole in order; never `join(' · ')` when a part can be a name, a number or a date.

### Words for codes (admin panel)

- What the API names by a code (a field of a history or a request, an action in a seller's Activity, a permission,
  an allergen, a courier's status, a condition) gets its word from `code-words` in `messages/en.json`, through the
  hooks of `apps/admin/src/shared/code-words.ts` (permissions: `roles/role-name.ts`). A code without a word is
  spelled out in English; a courier's unknown status is shown as it was sent, and the raw one is always the hint.
- `code-words.spec.tsx` reads the lists from the API's code: a new permission, Activity action or field, kind of
  system request, allergen or courier status fails there until it has a word.
- The audit log has words for everything it can name: `code-words.action` (every audited action), `target-type`,
  `audit-field`, `audit-area`, `audit-kind` and `audit-value`, read through `apps/admin/src/audit/` (`audit-words.ts`,
  `audit-value.ts`). An action reads "<past-tense verb> a/the <object>" ("Changed a seller's commission"), without who did
  it and without a full stop. The API's `audit-action-words.contract.spec.ts` fails for an action, a target type or a field
  without words, and for words of an action that is gone.
- A field's name in the audit log is `audit-field` first, then the shared `field`. Put a new one in `audit-field`: the pages
  that send `field` do not carry it. A whole number with a unit (`...Bps`, `...Days`) also needs a line in
  `audit-units.ts`.
- The seller panel names conditions and product types the same way (`catalog/code-names.ts`, `catalog.condition-name` and
  `catalog.type-name`); `code-names.spec.ts` compares them with the Market's configuration.
- Countries: `useCountries()` (seller panel: `useCountryOptions()`) gives the names (`countries` in `messages/en.json`) and the options in their order.
  The English ones stay in `packages/ui/src/data/countries.ts`. Never `Intl.DisplayNames`.

### Words of the kit

- The few words a kit component shows by itself (On, Off, Loading…, the labels of a `SearchSelect`) come
  from `KitWordsProvider`; without one they are English. Each panel fills it once, in its shell
  (`src/i18n/kit-words.tsx`).
- Bigger texts are a `copy` property with an English default: `FoodFactsSection`, `DescriptionWriter`,
  `WeeklyHoursFields`, and the third argument of `weeklyHoursText`. `kit-words.spec.tsx` compares each
  with the panel's English, so the two cannot drift apart.

## Names, numbers and addresses inside a right-to-left page

- A text value inside a translated sentence (`{name}`, `{email}`) becomes an island of its own direction by
  itself: `withPanelMessages(config, cwd, { isolateValues: true })` (`icu-messages-isolated.ts`; both
  panels use it). English and other left-to-right texts do not change. The result can hold invisible
  marks: never save it or compare it.
  A sentence that is all Latin ("Mondapac Australia", or an English fallback) is one island, also without values
  ("7 days" would read "days 7", and a full stop would jump to the front) and with markup in it (`t.rich`). A text
  without values that starts and ends with a letter ("Dashboard") needs no marks and gets none.
- A message of values and signs alone (`{from} – {to}`) is one island in the direction of the page, so that it can stand in
  another sentence.
- Use an inline `<bdi>` for a path, a code or a name in a table, not a block with `dir="ltr"`: the block moves the text to the
  other side of its column.
- Write an arrow between two values as `→`: the same file turns it round on a right-to-left page.
- A value on its own needs `<bdi>`, or `50 000 000 120` reads `120 000 000 50`. `DataList`,
  `SuperTable`, the title of `PageHeader` and the label of `CheckboxRow` do it for text values (not for JSX), `EmailText` for an address.
- Not inside `dir="auto"`: the browser leaves a `<bdi>` out when it works out the direction, so a parent whose
  only text is in one reads from left to right.
- A name or code inside a string (an option, a `title`, a filter chip) takes `isolate(...)`; facts joined with a sign,
  `partsText(['White', '1 kg'], locale)` ("White · 1 kg", or a path with `' › '`), of `apps/admin/src/shared/intl.ts`.
- A sign on either side of a number in a message ("+{count} more", "{age}+") stays on its side by itself; written in
  code it needs `ltr(...)`.
- A field without a `dir` keeps the order of what is typed (`styles.css`); a field for digits reads from left to
  right.

## Searching and typing in another script

- A list with a search box compares with `normalizeForSearch` (`packages/ui/src/select/search-select-logic.ts`): letters that
  differ only by keyboard (ی and ي, ک and ك, ة and ه) are one, digits too, and a zero-width joiner counts as a space or as nothing. The
  menu search and the command palette use it too. An option may carry `keywords` that are searched and never shown, such as
  the English name of a country. Hindi vowel signs are kept: they make another word.
- The API checks a typed name or search with `hasHiddenCharacter` of the shared kernel, never with `\p{C}` alone: that also
  refuses the joiners U+200C and U+200D, which ordinary Persian and Hindi words need.

## Choosing the language

- The account's language wins everywhere. On the sign-in pages, before there is an account, the choice is
  the cookie `mp-language` of that browser, which only holds the code of a published language.
- `LanguageSelect` of the kit is the control on the sign-in page and in the account menu: while it saves it keeps the
  focus (`aria-busy`, not `disabled`) and afterwards says the new language to a screen reader. Profile has a
  plain `Select`, saved with the rest of the page. During a staff preview neither control is shown.
- The bar of a staff preview is always the English of `messages/en.json`, never the texts being looked at.
- Nothing is offered while the panel has no published language: it looks as it did in English.

## Direction

- The page's `dir` decides; components never ask for the language. Layout uses logical classes only
  (`ms-`, `pe-`, `start-`, `text-end`; lint enforces it).
- `Icon` turns `arrow-left`, `chevron-left`, `chevron-right`, `chevrons-left` and `log-out` round by
  itself on a right-to-left page. Do not add a flip class. `mirror={false}` is for an arrow that names
  a physical side (the scroll arrows of `Tabs`).
- A drawing that stays left to right (a menu of the buyer site, a timeline) has `dir="ltr"`: an `Icon` in it needs
  `mirror={false}`, and a sentence of the panel in it its own `<bdi>`.
- Arrow keys follow the line of text: in Persian the left arrow goes to the next tab.
- Menus and popovers line up with the inline edge; side panels and toasts sit on the inline end.
- Left to right on every page, on purpose: charts (time runs left to right, the right arrow is the
  later day), gauges, one-time codes, image crop and focal point, fields with a prefix (`/go/`, `$`),
  and email, password, phone and web address fields (`TextField` and `SettingInput` do it).
- Columns of figures stay on the right in both directions, so their decimals line up:
  `text-end rtl:text-start` on the header and the cells.
- Long words of German and Greek must not push a layout: give a narrow label `break-words hyphens-auto`.
- Letter spacing breaks the joined Arabic letters: a heading with `tracking-wide` also needs
  `rtl:tracking-normal`.

## Fonts

`packages/ui/src/fonts/fonts.css` picks by `<html lang>`:

| Language                  | Font                                       |
| ------------------------- | ------------------------------------------ |
| Persian                   | Vazirmatn                                  |
| Arabic                    | Noto Sans Arabic                           |
| Hindi                     | Noto Sans Devanagari                       |
| Russian, Greek            | Noto Sans                                  |
| Chinese, Japanese, Korean | the device's own fonts, named per language |
| All others                | as in English                              |

The files are self-hosted with their licences (SIL OFL 1.1), from the `@fontsource` packages 5.3.1
(Devanagari 5.3.2). They are not preloaded, and a browser downloads one only when the page is in that
language and has a letter of it: an English page downloads none. In Persian, Arabic and Hindi, Latin
names and digits keep the English look. A new language with its own script needs faces and one rule in
this file; `fonts.spec.ts` checks files and licences.

## Checking a change

`packages/ui/test/direction-shots` draws the kit in all these languages, light and dark, and checks
that nothing scrolls sideways (its README has the command). `direction.spec.tsx` holds the behaviour in
both directions.
