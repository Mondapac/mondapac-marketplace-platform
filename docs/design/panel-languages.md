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

## Direction

- The page's `dir` decides; components never ask for the language. Layout uses logical classes only
  (`ms-`, `pe-`, `start-`, `text-end`; lint enforces it).
- `Icon` turns `arrow-left`, `chevron-left`, `chevron-right`, `chevrons-left` and `log-out` round by
  itself on a right-to-left page. Do not add a flip class. `mirror={false}` is for an arrow that names
  a physical side (the scroll arrows of `Tabs`).
- Arrow keys follow the line of text: in Persian the left arrow goes to the next tab.
- Menus and popovers line up with the inline edge; side panels and toasts sit on the inline end.
- Left to right on every page, on purpose: charts (time runs left to right, the right arrow is the
  later day), gauges, one-time codes, image crop and focal point, fields with a prefix (`/go/`, `$`),
  and email, password, phone and web address fields (`TextField` and `SettingInput` do it).
- Columns of figures stay on the right in both directions, so their decimals line up:
  `text-end rtl:text-start` on the header and the cells.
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
