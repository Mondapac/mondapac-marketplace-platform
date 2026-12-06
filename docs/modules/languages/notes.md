# languages: the Market's buyer languages (language module, build phase 3)

Speed mode (CLAUDE.md): no G1/G2 or design document. The owner approved the language module design
(v7) on 5 Dec 2026 and said «ساخت» for its ten build phases. The decision is ADR-0057.

## What the code does

- The supported-language registry is code: `SUPPORTED_LANGUAGES` (`en`, `fa`, `ar`: font, direction,
  plural forms, Stripe locale support). A new language is a code change, never a panel action.
- `languages.market_languages` holds each Market's added languages: one row per Market and language,
  state `draft`, `published` or `turned-off`, a version and `first_published_at`. The Market's
  default language (`defaultLocale` of its configuration) is never a row: it is always published.
- `languages.market_language_history` is insert-only: one row per change, with the reason of a
  turn-off. Every change also writes an audit row and an event (`languages.language-*.v1`).
- A trigger lets a row be deleted only while it is a draft that was never published, and never
  changes `first_published_at` once set. Removing a draft keeps its history; adding the language
  again starts a new row (a new aggregate).
- Admin routes `languages/admin/languages`: list, history, add, publish (with the two-step code,
  step-up action `languages.language.publish`), turn off (a reason, no code) and remove a draft.
  Keys: `languages.language.view` (Viewer role, seed version 41), `languages.language.manage`
  (protected), `languages.translation.edit` and `languages.translation.approve` (used from phase 5).
- Publishing asks the publish gate first. Until build phase 10 the gate is `PENDING_PUBLISH_GATE`:
  it answers "not ready", so no language can be published yet (fail closed).
- A turn-off raises the admin bell notice `admin.language-turned-off` for holders of
  `languages.language.manage`. The alert mail to senior admins is FE-20261206-language-turn-off-alert-mail.

## How other modules read it

- `LANGUAGES_FACADE` (`publishedLanguages`, `writableLanguages`): both start with the Market's default
  language; an unreadable store, or a refused caller, answers the default alone (the safe value).
- identity imports no module, so it reads the same answers through the platform token
  `MARKET_LANGUAGES` (`platform/languages`), bound by this module, which is global for that reason.
- identity: a buyer may keep only a published language on the profile (`locale` `not-published`).
- sellers: service area names are written in the writable languages, the default first.
- Phase 3b: modules whose ports answer synchronously (catalog, certification, blog, reviews, the
  seller store profile) read the platform token `MARKET_LOCALES` (`platform/languages/market-locales.ts`),
  bound here to `CachedMarketLocales`: a snapshot of every hosted Market read at start-up and then every
  5 seconds (a failed read keeps the last answer; before the first read the default language alone).
  `writable(market)` (Draft and Published) is what texts may be written in (catalogue, certification
  names, blog taxonomy, store profile); `published(market)` is what buyers choose or read (reviews,
  blog public reads, the product page's certificate names). A certification type revision must carry
  the default and the Published languages and may also carry Draft ones; the checked-in seed carries
  the default only.
- The storefront keeps one table of language names and directions (`apps/web/src/i18n/supported-languages.ts`)
  that mirrors the registry until phase 8 reads it from the API (FE-20261206-language-site-registry-from-api).
  Mail layout direction and the assistant quick-prompt boot check still read config
  (FE-20261206-language-mail-quick-prompts-config).
- The Viewer role now holds 40 keys, the cap of a seeded role (FE-20261206-role-seed-viewer-key-cap).

## Admin pages (language module build phase 4)

- Settings › Languages (`/settings/languages`, General group): the Market's languages in a plain table
  (name, direction, state, coverage columns), History (merged per-language history) and Add language
  (searchable list of the registry languages not yet added). Needs `languages.language.view`; Add and
  Remove need `languages.language.manage`.
- `/settings/languages/[language]`: state, the six-check publish checklist, history, and Remove draft
  (only a Draft never published). The coverage columns and every check read "—" / "Not done" until the
  translation store (phase 5) and the full gate (phase 10); Publish stays unavailable (aria-disabled,
  with "N checks left"). Publish, Turn off, Preview on site, Export and Import arrive with phases 10, 8, 6.
- The panel relay allows `GET/POST languages/admin/languages`, `GET .../:language/history` and
  `POST .../:language/remove` (language code segment `^[a-z]{2,3}$`); publish and turn-off are not relayed yet.
