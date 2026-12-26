# config/locales

Translation catalogues as configuration (INTL-11; identity design 9): text shown to people is
data keyed by locale, never a literal in core code. The API loads every catalogue when it
starts (`apps/api/src/platform/i18n/`) and refuses to start on an invalid one; `LOCALE_CONFIG_DIR`
names this directory.

Layout: `<locale>/<module>.json`. A locale directory is named by its canonical BCP 47 tag, a bare
language code (`en`; ADR-0057 decision 3, never a region tag). A file is a flat JSON object of
message keys to text; every key starts with the module's name (`identity.mail.common.ignore`).
Text is plain: no control or format characters, no markup. Named placeholders such as `{url}` and
`{duration}` are filled by code, never with user text.

Which locale is used is the caller's decision. For mail it is the Market's `defaultLocale`
(`config/markets/`), and a module checks at start-up that every hosted Market's locale has every
key it needs. Dates and numbers in a mail are formatted with the region tag built from that
language and the Market's code (`en` + `AU` -> `en-AU`, `marketIntlLocale`).

- `en/identity.json`: the mails of identity slice 3 (`ux.md` 5, E1 and E12).
  `identity.mail.common.footer` is marked (L) in `ux.md`: legal wording is pending and this text
  is a placeholder. The mails to customers are not in the English file: their words are the parts in
  `apps/api/src/platform/mail/texts/parts/account-mails.ts` (docs/modules/notifications/mail-texts.md).
  A catalogue of another language holds a text for each of those parts too.
- `en/assistant.json`: the buyer assistant's quick prompts (`assistant.quick-prompt.1` to `.6`,
  at most 80 characters each), the buttons under the widget's welcome text. Draft copy for Reza.
- The reviewer notice (`ux.md` E3, identity design 8.7) uses `identity.mail.reviewer-notice.admin.*`
  and `identity.mail.common.account-line.admin`: fixed text with no seller data. The English wording
  is a draft for Reza and Jafar.

The synthetic test Market ZZ uses `ja`, in `test/fixtures/locales/` (not reviewed copy; a real
Japanese Market gets its wording from the product designer).
