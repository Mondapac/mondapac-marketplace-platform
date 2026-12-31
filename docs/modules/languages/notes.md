# languages: the Market's buyer languages (language module, build phase 3)

Speed mode (CLAUDE.md): no G1/G2 or design document. The owner approved the language module design
(v7) on 5 Dec 2026 and said «ساخت» for its ten build phases. The decision is ADR-0057.

## What the code does

- The supported-language registry is code: `SUPPORTED_LANGUAGES` (`en` and the twelve languages of
  ADR-0068: names, `lang` value, direction, font, plural forms, Stripe locale support, claim words
  covered). A new language is a code change, never a panel action.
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
- Publishing asks the publish gate first (the full gate of build phase 10, below); an error counts
  as not ready, and no two-step code is spent.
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
- `CONTENT_LANGUAGES` (`platform/languages/content-languages.ts`, use case
  `languages.read-content-languages`): every language of the Market with names, direction, state and
  `writable`, for an admin page that keeps a text per language (the brand page). An unreadable store
  or a caller who is not an admin answers null, never a shorter list; the asking module checks its
  own key first.
- The site and the panels read the registry from `@mondapac/ui/languages`, a generated file (see
  "Twelve languages, one list" below).
  Mail layout direction and the assistant quick-prompt boot check still read config
  (FE-20261206-language-mail-quick-prompts-config).
- The Viewer role now holds 40 keys, the cap of a seeded role (FE-20261206-role-seed-viewer-key-cap).

## Admin pages (language module build phase 4)

- Settings › Languages (`/settings/languages`, General group): the Market's languages in a plain table
  (name, direction and one column per surface since plan 1.7, see "The Languages page" below), History (merged per-language history) and Add language
  (searchable list of the registry languages not yet added). Needs `languages.language.view`; Add and
  Remove need `languages.language.manage`.
- `/settings/languages/[language]`: state, the six-check publish checklist, history, and Remove draft
  (only a Draft never published). The coverage columns and every check read "—" / "Not done" until the
  translation store (phase 5) and the full gate (phase 10); Publish stays unavailable (aria-disabled,
  with "N checks left"). Publish, Turn off, Preview on site, Export and Import arrive with phases 10, 8, 6.
- The panel relay allows `GET/POST languages/admin/languages`, `GET .../:language/history` and
  `POST .../:language/remove` (language code segment `^[a-z]{2,3}$`); publish and turn-off are not relayed yet.

## Translation store (language module build phase 5)

- Key manifest: `packages/translation-kit` reads `en.json` and the buyer-mail catalogue at its build and
  writes the manifest (key, kind `site`/`email`, English, fingerprint = first 12 hex of SHA-256 of the
  English). The API reads it through the `@mondapac/translation-kit/manifest` subpath (tsconfig maps it to
  a `.d.ts`, jest to `manifest.source-tree.ts`); `scripts/check-built-manifest.mjs` runs at the end of the build.
- Key sync is a release step: the `sync-translation-keys` job (system actor) takes an advisory lock
  (named statement), runs only for a release newer than the one stored, inserts new keys, marks changed
  English (translations become `changed`), revives returned keys and marks gone keys `obsolete`. Nothing is deleted.
  It works in batches; see "Ready for 37,000 texts" below.
- Tables (`languages` schema): `translation_keys`, `translation_release`, `translations` (one row per
  Market, language and key; no row = Missing), insert-only `translation_revisions`, `catalogue_versions`.
- Statuses: `draft`, `reviewed`, `needs-approval`, `changed`, `obsolete`; only `reviewed` reaches buyers.
- Saving checks the ICU message against the English (same placeholders and types, same select branches,
  every plural form of the language, exactly the English rich tags, no other HTML, no control or bidi
  characters U+202A–202E and U+2066–2069). A claim word in the English (`hasClaimWord`) or in the text
  (`hasClaimWordIn` with its language, `claim-words.md`; both fail closed)
  makes the row sensitive: it waits as `needs-approval` until someone other than its author approves it
  (a CHECK also keeps approver different from author).
- `expectedVersion` is the version the user saw; 0 means nothing is saved yet (first save races end as `translations.conflict`).
- Catalogue API: `GET languages/catalogue/version` and `GET languages/catalogue` (anonymous, published
  languages only, Reviewed texts). A save marks the language `pending`; changes inside a 5 second window
  share one new version.
- Admin routes: `GET languages/admin/translations` (status, area, search, mine, sort, page, pageSize ≤ 200,
  with counts), `.../coverage`, `.../to-approve`, `POST .../save`, `POST .../approve`. Settings › Languages
  showed one Coverage column from `.../coverage` until plan 1.7; no page reads that route now.

## Translations super list (language module build phase 7)

- Admin page: CMS › Translations (`/content/translations`, menu entry for `languages.translation.edit`; an
  outside translator holds only the two translation keys, so the page reads its languages from
  `GET languages/admin/translation-list/languages`, not from the language keys' route). The chosen language
  is in the address (`?language=`) and in the `translations-language` cookie.
- API (`AdminTranslationListController`, path `languages/admin/translation-list`, `language` is a query
  key): the list on the platform list contract (`view`, `q`, `area`, `kind`, `status`, `claim=yes`,
  `placeholders=yes`, `sort` area|uses|updated|english, `direction`, `paging`, `page`, `pageSize` ≤ 100),
  `/counts` (views for the filters on show), `/languages` and `/export` (CSV or XLSX; the chosen row ids
  or the list's query; at most 10,000 rows).
- A row is a group of keys that share an English text AND a translation (same kind, status, author flags).
  `uses` counts its keys; the row id is its first key; saving or approving a row writes every key in
  turn with the version each key had. A key translated differently leaves the group by itself ("Translate
  separately" needs no stored flag; its menu item is deferred, see the register).
- Views: To translate (missing and draft, the default), Needs second approval (approvers only), English
  changed, All, My edits. Counts follow the other filters, not the page.
- Saved personal and shared filters: list key `admin.languages.translations` (in the lists audit vocabulary),
  view key `languages.translation.edit`, share key `languages.language.manage`; the payload never holds the
  language or the page, so a filter works on whichever language is open.
- In-cell editing: Enter saves and moves down, Tab saves and moves to the next empty text, Esc cancels,
  Shift+Enter is a new line, blur saves; the field takes the language's direction; the API's checks
  (placeholders, plural forms, tags, claim words) answer under the field. Bulk action: Approve (a second
  person, one confirmation), Export.
- The filter Where (`kind`) is the place a text is shown: `site`, `email` or `page`.
- Grouping, counts, order and paging run in the database; see "Ready for 37,000 texts" below.
- Not in phase 7 (registered in docs/future-enhancements): Glossary, Translate separately, Show on site,
  History, Edit in drawer, Clear translation, filters Longer than space / Edited by / date. The header ⋯
  menu (Export XLSX translator file, Import) comes with phase 6.

## Storefront reads the Market's languages (build phase 8, part 1)

- `apps/web/src/i18n/catalogue-source.ts`: the published list (`GET languages/catalogue`) and a language's
  catalogue version are each reused at most 5 s (a failure 2 s); the body is read only when the version moves
  and is kept by (Market, language, version), 8 bodies per process. Any failure shows English.
- `messages.ts` nests the dotted keys over the English tree (keys with `__proto__`, empty segments or under a text
  are dropped). `proxy.ts` sets `Cache-Control: private, no-store` on documents once a second language is published.
- Needs the API routes of PR 1697; without them the site stays English. Staff preview (Draft languages) is the
  next PR.

## Public catalogue hardening (before build phase 8)

- `GET languages/catalogue` (new): the default language first, then the Published ones; never cached.
- `GET languages/catalogue/:language` and `/:language/version` carry the strong ETag `"<language>.<version>"`,
  `Cache-Control: no-cache` and `Vary: X-Market-Id`; `If-None-Match` of the current version answers 304, and
  the body route decides that from the cheap version read, without loading the texts.
- Own rate-limit class `public-catalogue` (Market `requestLimits.publicCataloguePerMinute`, AU 120, Redis
  store; migration 20261206030000 widens the counter key CHECK).

## Translator XLSX file (language module build phase 6)

- Export: `GET languages/admin/translations/export?language=fa` (needs `languages.translation.edit`) answers an
  `.xlsx` attachment: the sheet named after the language (English name, e.g. `Persian`) with columns
  `# | Type | Key | English | Notes | <Language> | Fingerprint | Status | Version`, one row per active key in key order,
  then a `Read me` sheet. Every cell is text; a text that a spreadsheet would run as a formula (`= + - @`, tab,
  CR, also behind leading spaces) is written with a leading quote (`guardCell`, the same rule as the CSV
  exports) and the import takes it off (`unguardCell`). One audit row `languages.translations.exported`.
- Notes column: `translatorNote()` in `packages/translation-kit` (from the full ICU parse: real placeholders,
  plural forms, select words, tags; never words inside a branch).
- Import: `POST languages/admin/translations/import` with JSON `{language, data (base64 XLSX, at most 10 MiB),
asDraft?, dryRun?}`; the body takes the large raw parser only with an admin cookie and the CSRF header
  (`isTranslationImportUploadRequest`). The file is read by the shared hardened reader `platform/xlsx-import`
  (zip-bomb and container checks, no macro, no formula, isolated worker, one parse at a time, 5,000 rows) and
  only the sheet named after the language (`ParseOptions.sheet`; `file.sheet-not-found` otherwise). Required
  header names: `Key`, `Fingerprint` and the language's English name; column H and the others are ignored.
- Each row: no text written = skipped (`empty`); a key that is not active (`unknown-key`), a repeated key, a
  missing key or fingerprint (`incomplete-row`) or a fingerprint that no longer matches the English
  (`english-changed`) is refused and listed; a text equal to the saved one is `unchanged`; any other row is
  saved by `writeText`, the same code as the save in the list (checks, status, revision, audit row), so a
  claim word becomes `needs-approval` and a check refusal is `rejected` (codes and names only).
  Rows are saved in units of 200; one catalogue change per unit. `asDraft` saves every row as a Draft;
  `dryRun` runs the same checks and writes nothing. The answer holds counts and the first 200 refused rows.
  One audit row `languages.translations.imported` (counts only).
- Check on the 5 Dec draft file (main e1e2eea manifest, 1,797 rows per language): 1,708 Reviewed, 38 Needs
  approval, 51 refused: 14 `english-changed` (identity mail), 35 `unknown-key` (`notifications.*` order-mail
  rows: the manifest has no order-mail keys until phase 9) and 2 `rejected` with `claim.new-claim`
  (`account.auth.email-change.rejected-body`, `checkout.note-help`: the draft text adds a claim word).
- Shared code moved: the XLSX parser (`platform/xlsx-import/`, was `catalog/infrastructure/xlsx/`) and the pure
  import rules (`IMPORT_LIMITS`, `ParsedTable`, `FileRefusal`, `readImportFile`, `csvParser`: package
  `@mondapac/platform-import`, because a module's domain may import only that package and the kernel).
  The catalog keeps its own import names as re-exports.
- Deferred: hourly cap per admin (FE-20261206-language-translation-import-rate-limit), CSV export of the list
  (FE-20261206-language-translation-export-csv).

## Staff preview of a language (build phase 8, part 2)

- Permission: `languages.language.view` (design 6.5: "preview" is in the view key), checked when the preview
  starts and again on every read of it. Refused in an acting-as session.
- `POST languages/admin/preview {language}` (admin, CSRF): an added Draft or Published language, never the
  default. Mints a 32-byte link token (`mlp1_…`), stores only its SHA-256 in `languages.preview_sessions` with
  the admin's account and session ids, the Market and the language, valid one hour; audit
  `languages.preview.started` (language and lifetime only). Answers the buyer-site address
  `<first allowedOrigins.customer>/language-preview?token=…`, `no-store`, `Referrer-Policy: no-referrer`.
- The site's `GET /language-preview` route calls `POST languages/preview/redeem {token}` (anonymous,
  `public-catalogue` rate-limit class): one conditional UPDATE spends the link once and stores the SHA-256 of a
  new cookie secret (`mlc1_…`). The route sets `__Host-language-preview-<Market>` (HttpOnly, Secure,
  SameSite=Lax, path /, max-age to the end of the hour) and answers 303 to `/` with `no-referrer`, `no-store`.
- Every page with the cookie: `GET languages/preview` with the value in the `x-language-preview` header (never
  the address), reused at most 5 s per cookie. The API answers only while the row is redeemed, not ended and not
  expired, the admin session is live (`JobCallContexts.asLiveAdmin`, identity's `resumeLiveAdmin`: not revoked
  for any reason, sign-out included, inside both lifetimes and the idle timeout, no bulk end), the admin still
  holds the permission (`AuthorisationCheck`), and the language is still Draft or Published. It answers the
  saved texts of every status but Obsolete. Otherwise 404 `languages.preview-invalid` and the proxy drops the
  cookie.
- A previewed page: locale and messages of the preview (request.ts), the bar "Preview — buyers can't see this"
  with Exit (a plain form post to `/language-preview/exit`, refused from another site, ends the row on the API
  and drops the cookie), `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`. It changes the
  language only. Without the cookie nothing changes.
- Admin: "Preview on site" on Settings › Languages › a language (Draft or Published); the tab opens inside the
  click, gets no opener and is closed again on a refusal.
- Later (docs/future-enhancements): FE-20261206-language-preview-row-purge, -outage-keeps-cookie,
  -invalid-notice, -idle-session; "Show on site" stays in FE-20261206-language-translations-row-tools.

## Phase 9: buyer mail in the profile language

- `languages.read-mail-catalogue` (rule `system`) serves the same Reviewed texts as
  `read-translation-catalogue`; `LanguagesFacade.translationCatalogue` picks it when the caller is
  the system actor (closes FE-20261206-language-catalogue-system-actor). `notifications` reads the
  profile language through `identity.customerLanguageOf` and renders with `renderTemplate(..., translated)`.
  See docs/modules/notifications/order-emails.md.

## Phase 10: the full publish gate (part 1, backend)

- `StorePublishGate` (application/gate-flow.ts) replaces `PENDING_PUBLISH_GATE`. Six checks, pure in
  domain/publish-gate.ts: site text Reviewed, buyer emails Reviewed (every active key of the kind;
  Needs approval, Draft and Changed are not), fixed lists, claim words, legal pages, native review.
  `languages.publish-language` asks it again on the server: 409 `languages.gate-not-ready` with
  `checksLeft` (the native review is not counted), 409 `languages.native-review-missing` when nobody signed and the request
  does not say `withoutNativeReview: true`, and 409 `languages.native-reviewer-cannot-publish` when the admin signed the
  language off as its native reviewer (four eyes).
- Fixed lists: categories, attributes, attribute values, tags (catalog) and certificate types
  (certification), counted by `FixedListCoverageSource`s (platform/languages/fixed-list-coverage.ts)
  that `LanguagesGateBindingModule` binds at start. A list with no source, or a count that fails,
  makes the check not done (fail closed). Counts only; the gate's use case checks access.
- Claim words: the registry flag `claimWordsCovered` (the shared check reads the language's script
  and spellings, checked as claim-words.md says): en, fa, ar, zh and hi are covered.
- Legal pages: one lawyer sign-off for the whole site, see "Legal pages in English only" below.
- The gate is asked at publish time only: a Live language stays Live when a later change (new
  English, a changed legal page, a fixed-list entry added) would fail the gate; the language page
  shows the open checks again and the next publish needs them done. Fixed lists count an entry as
  translated when it has a name in the language (categories, attributes, values, tags,
  certificate types); a text check beyond the name is not made. Malware scan of the approval file
  runs only when a scanner is configured (FE-20261206-language-sign-off-scanner-required).
- Native review: `languages.native_reviews`, one per language row, before or after the first publish. It is shown and not
  required (ADR-0068 decision 5, 30 December 2026): the page says "Not reviewed by a native reader", the admin ticks "Publish
  without a native review", and the audit row of the publish holds `nativeReviewed: false`.
- Routes (`languages/admin/languages/:language/...`): `GET gate` (view key), `POST native-review`
  (`languages.translation.approve`). Audit action `languages.native-review.signed`.
- Deferred: FE-20261206-language-sign-off-pdf-inspection (the certification intake's PDF active
  content checks for the approval file), FE-20261206-language-sign-off-file-sweep (a file whose row
  was never written). Parts 2 (admin Publish, Turn off and sign-off dialogs, relay) and 3 (the
  buyer's one-time notice and the end-to-end test) follow in their own PRs.

## Phase 10: the language page (part 2, admin)

- Settings › Languages › one language reads `GET .../gate` with the page and shows the six checks
  (progress, status label, the work in its own column). A failed read says so and keeps Publish
  off. Site text and emails link to the Translations list of the language.
  The legal pages: see "Legal pages in English only" below. "Sign off" for the native
  review needs `languages.translation.approve`; the admin who signed it sees Publish off with the
  reason (the server refuses too).
- Publish: a summary dialog, then the shared step-up code dialog (`useGuardedCall`); the server
  asks the gate again. Turn off: in the ⋯ menu of a Published language, a reason of 1 to 500
  characters, no code. The impact count ("N buyers will see English") comes with part 3, with the
  buyer's one-time notice.
- Relay: the gate, publish, turn-off and native-review, all with the `:language` segment check.

## Phase 10: buyers after a Turn off (part 3)

- Turn off impact: `GET languages/admin/languages/:language/turn-off-impact` (manage key) answers
  `{ language, buyers }`, the active customer accounts that keep the language on their profile;
  `buyers` is null when it could not be counted. Identity answers the count through the platform
  port `BUYER_LANGUAGE_COUNT` (`platform/languages/buyer-language-count.ts`), bound at start by
  `LanguagesGateBindingModule` (it now imports `IdentityModule`). The admin Turn off dialog reads it
  when it opens ("N buyers will see English") and never waits for it.
- One-time notice (design 7, N4): the buyer's Settings page reads the kept profile language even
  when only English is published (`readKeptLocale`). A kept language that is not published shows a
  notice in the Language card, in English with one line in the former language (`lang`, `dir`),
  `role="status"`; closing it saves English to the account, so it is not shown again (a buyer who
  wants the language back after a new publish chooses it again). The card shows its select only
  when the Market publishes more than one language. The notice's two non-English lines
  (`supported-languages.ts`) are customer-facing text for the owner's approval.
- End-to-end: `packages/storefront-e2e/language-gate.e2e.ts` (Draft checks, server refusal after the
  code, impact count, buyer Settings). Deferred: FE-20261206-language-publish-e2e (the publish,
  turn-off and notice path, once the English legal pages exist), FE-20261206-language-buyer-count-index.

## Draft translations imported (after phase 10, john 5 Dec 2026)

- Fix: the import read the translation keys outside a unit of work, so every real import answered 500
  (`NoUnitOfWorkError`; the in-memory spec did not see it). The keys are now read in the first read-only
  unit; `test/db/languages-translations.db-spec.ts` imports a file through the Prisma store (dry run, then
  real).
- How the draft texts get in: ops-data pack `languages` (`scripts/ops-data/packs/languages.mjs`), not a
  seed and not a migration. It adds each language of the scenario (AU: `fa`, `ar`) as a Draft and calls
  the same `POST languages/admin/translations/import` as a translator file, so every row passes the
  fingerprint, ICU and claim checks and gets the module's review state. A language that already has texts,
  or is not a Draft, is left alone. Nothing publishes a language: buyers see no change.
- Since translation plan 2.1 the pack imports every row as an **AI draft** (below), because an AI wrote them: nothing
  is live until a person approves it. The counts in the next lines are of the first import.
- Texts: `scripts/ops-data/translations/draft-fa-ar.json` (the 5 Dec workbook, rows `[key, fingerprint,
text, draft?]`). A fourth cell says why a row needs care and goes into Details (until plan 2.1 it imported the row as a Draft): `native-review` (26 per language),
  `second-approval` (the translator marked a claim the claim check does not find: 1 Arabic row) and
  `reworded` (2 per language, see below). The 14 identity-mail rows whose English changed only from
  "MondaPac" to "Mondapac" carry the new fingerprint (their text already said Mondapac).
- Result on main b023f8b (manifest 1,851 keys): fa 1,731 Reviewed, 38 Needs approval, 28 Draft; ar 1,730
  Reviewed, 38 Needs approval, 29 Draft; 0 refused. 54 newer keys (reviews, review policy and a few
  others) have no draft text yet and show English.
- Reworded: the claim check joins words split by spaces, so `یا سلامت` reads as "اسلام", `آن، با تیم` as
  "نباتی", and Arabic `…حل ال…` (`يحل الرمز`, `مراحل الدفع`) as "حلال"; those four draft texts were
  reworded. The false positives stay (FE-20261206-language-claim-join-false-positives).
- The Download and Upload items of the Translations header menu came with translation plan 0.6 (below).
- Showcase texts (showcases phase 2, 22 Dec 2026): page keys also take the prefix
  `showcase.<lowercase uuid>.`; storefront syncs them through `syncPageTexts`. `pageTextsOf(context,
language, prefixes)` and `readPageTexts` with `prefixes` (1 to 8, `MAX_PAGE_PREFIXES_READ`) read the
  Reviewed texts of several showcases in one query; a fault answers `null`.
- Popup texts (popup upgrade PR 4.3, 24 Dec 2026): page keys `page.p-<popup id>.<part>`, synced by
  storefront through `syncPageTexts`. `reviewedPageKeys(context, keys)` (at most 3,000 keys,
  `MAX_PAGE_KEYS_READ`) says which of them are Reviewed, for each Published language but the default
  one, in one query and without any text; a fault answers `null`.

## Twelve languages, one list (translation plan 0.1, ADR-0068)

- To add or change a language: edit `domain/supported-languages.ts`, run
  `node scripts/generate-language-registry.mjs`, and commit both files. `pnpm boundaries` fails while
  they differ. The generated file is `packages/ui/src/languages/registry.generated.ts`.
- `claimWordsCovered` is `false` for ru, it, fil, ms, de, el, ko and ja, so the gate refuses to publish them.
  Their claim words are in the check; the flag becomes `true` per language after the steps at the end
  of `claim-words.md`. The worker of that release judges every stored row of the
  language again (see "Claim words judged again").
- `font` says which font a page needs: the brand fonts, a self-hosted file, or the device's own font
  (Chinese, Japanese, Korean). The files arrive with the panel and site work.
- `fil` has three letters. `apps/api/test/language-codes.spec.ts` reads the patterns that stand
  beside a language or locale name in the API, the apps and the migrations, and fails when one refuses
  a registry code. A pattern written elsewhere (a route path, a helper) is not seen: use
  `LANGUAGE_CODE_PATTERN` of the shared kernel in new code.
- Lists that hold one entry per language have room for all of them: plan names (`MAX_LANGUAGES`) and
  slider pictures (`SLIDER_LIMITS.languages`) went from 10 to 20.
- **Deploy notes.** The list of codes is closed in audit rows and events. Deploy the API and the
  worker together, and add none of the new languages before every node runs this version: an old
  worker puts an event with a new code in the dead letters. The panels and the site may follow in any
  order. Before a rollback, check that no new language was ever added, a removed draft too
  (`SELECT DISTINCT language FROM languages.market_language_history`); if one was, wait until every
  event of `languages.outbox` is delivered. Check also that no plan and no slider holds more than ten
  languages: the old code refuses them.

## The buyer site in twelve languages (translation plan 3.1)

- **Fonts** (`apps/web/src/i18n/fonts.ts`, end of `globals.css`): a script font stands first on its page
  and is held to its own letters by `unicode-range`; Latin letters, digits and prices stay in the brand
  fonts. It must not stand second: `next/font` puts an Arial stand-in behind each brand font, and Arial
  has Arabic, Cyrillic and Greek letters, so on a computer with Arial the script font was never used
  (Persian and Arabic had this fault too). Hindi, Russian and Greek use the panels' files; Chinese,
  Japanese and Korean the device's own fonts, named per language. None is preloaded.
- **Numbers and money** (`src/format/number.ts`, `money.ts`): 1,234,567.50 in every language, by
  `@mondapac/ui/format`; `next.config.ts` brings the same rules to numbers inside translated texts. The
  site keeps "A$". Do not use `Intl.NumberFormat` or `useFormatter()` for something a buyer reads.
  Amounts in the emails and in the popup's own English terms use `numberLocale` of the shared kernel.
  Dates in the identity emails and in the popup terms are always Gregorian with Latin digits.
- **Line breaks** (end of `globals.css`): Chinese and Japanese break by their strict rules, Korean only
  between words, and German, Greek and Russian words of ten letters or more are divided by the
  browser's own rules. A German noun keeps its capital inside a sentence (`lowerInSentence`).
  A letter-spacing reset for joined scripts leaves drawings (SVG) alone, and Hindi gets taller lines where a
  card cuts its text.
- `<html lang>` comes from the registry (`zh-Hans`); the API is still asked with the bare code.
- **Card fields**: Stripe gets the page's language where it has it, English for Persian and Hindi, and
  no longer follows the browser's language on an English page.
- `catalogue-source.ts` keeps two versions of every registry language for each Market in memory.

## A guest's language (translation plan 3.2)

A guest can choose a language only in the store header's picker, which an admin switches on in Settings >
Storefront > Appearance and fills from the published languages. Turning a language off here needs no step
there: the picker and the guest's cookie follow the published list. See
`docs/modules/storefront/appearance.md`, "Store header".

## Panel languages (translation plan 1.2, ADR-0068 decisions 3 and 4)

- **Three surfaces**: `site` (with buyer mail and the pages), `seller-panel`, `admin-panel`
  (`domain/surfaces.ts`). `market_languages` stays the list of the Market's languages and the state of the
  site; `panel_languages` holds the state of a language on one panel. No row means a Draft nobody has worked
  on, shown with version 0. English is the default of both panels, whatever the Market's default is, and has
  no panel state.
- **The gate of a panel** (`domain/panel-gate.ts`) has three checks: every active text of the panel Reviewed,
  every text on the sensitive list of the running code approved by a second person, and "pages seen",
  which a person with `languages.language.manage` ticks. A text saved before its key joined the
  sensitive list has no approver and keeps the gate red until it is saved and approved again. Turning a
  language off clears the tick.
- **Publish** needs `languages.language.manage` and the two-step code of `languages.language.publish`;
  **turn off** needs a reason. History rows and audit rows name the surface. The events are
  `languages.panel-language-published.v1` and `languages.panel-language-turned-off.v1`: new types, so the notice
  about buyers does not go out for a panel.
- **A language cannot be removed** from the Market while a panel shows it or has shown it. A change of a panel
  first takes the lock of the language's row (`hold`), so a removal and a change never pass each other.
- **Admin routes**: `GET languages/admin/language-surfaces` (every language on the three surfaces with its state,
  version and checks left), and under `languages/admin/languages/:language/panels/:surface`: `gate`,
  `pages-seen`, `publish`, `turn-off`. `GET .../languages/:language/history` takes `?surface=` (the site by
  default). The admin panel relays them since plan 1.7.
- **What a panel reads**: `languages/admin/panel-texts/:language` and `languages/seller/panel-texts/:language`, with
  `/version` beside it. The panel comes from the session, never from the request; a seller who is not approved
  reads too. `Cache-Control: private, no-cache`, an ETag of language, version and
  the rules of the release that decide what is shown (compare the tag, not the version number alone), 304 for a
  known one, 404
  `languages.not-found` for English and for a language that the panel has not published. The keys carry their
  prefix; `panelMessages` of the translation kit makes the message tree.
- **What anyone may read**: `languages/admin/sign-in-texts` and `languages/seller/sign-in-texts` answer the languages
  the panel offers, and `/:language` the texts of the pages before sign-in: the closed list of prefixes in
  `domain/panel-sign-in.ts`. `panel-sign-in.spec.ts` reads the code of those pages: a page that names a text
  outside the list fails it. A new section on the list makes its texts public, so it needs Hassan's review.
- **The choice of a user** (`identity`, Profile): a language published on the user's own panel, through the
  platform token `PANEL_LANGUAGES`. A saved language that is turned off stays saved and the panel is in
  English meanwhile; a change of the time zone alone keeps it.
- **Versions per surface**: the site's version stays in `catalogue_versions`, each panel has its own in
  `panel_catalogue_versions`, so work on a panel no longer makes the site load its catalogue again, and work on
  one panel does not move the other. Two tables, because the release before reads the first one by language alone
  and would move a panel's row in place of the site's.
- **A sensitive text without a second person is not shown**: when a key joins the sensitive list after its text was
  saved, the panel shows its English until the text is saved and approved again.
- **A translator's scope** (`translator_scopes`): the languages and surfaces an account may work on. It gives no
  permission, it only limits. Without a scope only an account with `languages.language.manage` translates; any
  other account with the translation keys can do nothing until it has one (seeing the languages is not enough:
  the default Viewer role may). A scope also limits an account that manages the languages. Save, approve, both lists, counts, exports, file parts, upload and the native
  review ask it in the use case (`TRANSLATOR_ACCESS`), so the panel is not the control. A key outside the scope
  answers like a key that does not exist. The staff preview of the site stays open to
  `languages.language.view`, but a scoped account starts one only for its languages and with the site in its scope;
  a preview that already runs ends within its hour. The API does not look the account id up: the page picks it from a list. When the scope cannot be read, nothing is allowed. Nobody sets their
  own (use case and CHECK). Routes: `languages/admin/translator-scopes`; the page is Settings › Languages › Translators.
- **The site gate counts in the database** (`coverage`) and reads no translation, no longer a
  whole language.
- **Someone has to see a panel in a language before it is published**: both panels have a staff preview since plans 1.3 and
  1.4 (below), because a panel shows only published languages. It is a separate read for staff with
  `languages.language.view`, never a flag on the routes above.
- **A Market whose default language is not English** cannot offer that language in its panels yet: the default has no
  row in `market_languages` and is not translated (FE-20261225-panel-language-of-market-default).
- **Before an outside translator gets an account**: this release and the Version column of the translator's file
  (below) on every node, and a scope on the account.
- **Deploy**: migration `20261225185600` when nobody edits languages, then API and worker. Give every account that
  translates without `languages.language.manage` a scope (`languages/admin/translator-scopes/:accountId`), or it can translate nothing. Publish no
  panel language and give no outside translator an account before the last old node is gone: an old node knows
  no scope.
- **Rollback**: turn the panel languages off and take the translation permissions from outside translators first,
  then run the older image; it reads and writes none of the new tables. It cannot remove a language that has a row
  in `panel_languages` (the foreign key refuses). `down.sql` refuses while the history holds a change of a panel;
  after a down and a new up the panels' versions start again at 1.

## Ready for 37,000 texts (translation plan 0.3)

- **The list reads one statement.** `languages.translation-groups` (raw read port, ADR-0030) joins the
  keys with one language's translations, groups, filters, counts every view and returns one page.
  `languages.translation-rows` does the same per key for `GET languages/admin/translations` and
  `.../to-approve`. Coverage and the areas are Prisma `groupBy` reads. No list request loads a
  whole language, and since plan 1.2 the publish gate does not either.
- **The rules exist twice on purpose.** `application/testing/translation-list-reference.ts` holds them in
  TypeScript for the in-memory store, and `test/db/languages-translation-list.db-suite.ts` compares the SQL
  with it on random rows of both Markets. Change both sides together.
- **Two facts are stored on a key**, because only code can work them out: `area` (`areaOf`) and
  `claim_word` (`hasClaimWord`). `keyFacts` answers them, every sync writes them,
  and the job repairs them when the code's answer moved, in every worker start and daily run. NULL means not
  worked out yet: the claim filter then keeps the key, the area filter does not. The list shows the area
  that the code answers now, so a changed `areaOf` needs only the next sync to filter by it.
- **A new kind of key** needs all of these: `KEY_KINDS` (`domain/translation.ts`; the API's enums follow
  it), the CHECK of `translation_keys.kind`, `TRANSLATION_KINDS` and `translations.list.filter.kind` in
  the admin, the shape of `kind` in the admin relay (`apps/admin/src/server/bff.ts`, four routes: the
  list, its counts, its export and the translator's file), and `KIND_LABEL` of
  `application/translations-file-flow.ts` (the compiler asks for it).
  Decide also: `CATALOGUE_KINDS` lists the kinds the public catalogue and the preview serve, so a new
  one stays private until it is added there; `SITE_KINDS` lists those that count as the site (publish
  gate, coverage), and the publish gate (`evaluateGate`) checks only `site` and
  `email` texts, so a new kind of the site needs its own check there or a language can be published
  without it; a kind that comes with the release also goes in `TRANSLATION_KINDS` of
  `packages/translation-kit/src/manifest.ts`, and one that does not must be left out of `planKeySync`,
  as `page` is, or the next release turns it obsolete, and needs a sync of its own (`planPageSync` handles
  only `page`).
- **A save holds its key** (`holdKey`): it locks the key's row and checks that the English is still the one
  the text was judged against. A sync waits for it, and a save that comes after a sync answers
  `translations.conflict`, so no text stays Reviewed for English that is gone.
- **The key sync works in batches** of 500 keys, one unit each, under the Market's lock. Each batch
  reads its keys again and plans them again, so a run that stopped is finished by the next one and
  nothing is done twice. `translation_release.syncing_release` names the release under way: a worker of
  an older release that finds a newer one there stops. The release is recorded in the last unit; until
  then the row says release 0 with hash `000000000000` when the Market never had one. While a sync runs
  (seconds), some keys are of the new release and some of the old one; texts whose English changed
  show English as soon as their batch is in.
- **Two workers of one release share the work.** The first to end reports `synced` with the keys it
  wrote itself, so the log's counts can be below the release's; the other reports `up-to-date`.
- **Measured** (PostgreSQL 16, 4 cores, 37,000 keys, 12 languages, about 400,000 translations): one page
  with its counts 0.11 to 0.17 s, an export of 10,000 rows 0.33 s, the areas 0.03 s, coverage of all
  languages 0.09 s. First sync of all keys 15 s, longest unit 0.4 s; 500 changed texts 5 s, longest
  unit 1.0 s; 6,400 changed texts 15 s; the daily run with nothing to do 4 s, nearly all of it the claim
  check, in turns of 5 ms
  (`take-turns.ts`): longer ones held up every other job at the worker's start. The insert of new keys
  still checks up to 500 texts in one go, about 0.05 s. No new index: a page reads all keys of one language by design.
- **Deploy**: migration `20261225178065`, then API and worker, then the job runs at the worker's start and
  fills `claim_word`. Until it has run, the claim filter keeps every row. An old node that syncs a page
  leaves a new key without facts, and a changed text with its old `claim_word`: the claim filter may then
  miss that key until the next worker start or daily run (saving and approving check the words
  again, so nothing unsafe is published). An old worker does not know `syncing_release`. So when the
  last old node is gone, restart one worker and check that `translation_release.release` is the release that runs.
- **Rollback**: old code runs on the new columns; run `down.sql` only after every node is old. If a release
  is withdrawn while its sync is half done, the texts it already moved stay Changed (buyers read
  English) and the release before cannot move them back: go forward with a newer release.

## Panel texts in the key list (translation plan 0.2, ADR-0068 decisions 3 and 6)
- **Two more kinds, `admin` and `seller`:** every text of `apps/admin/messages/en.json` and
  `apps/seller/messages/en.json` is a key of the release manifest, about 34,100 beside the site's 3,000.
  No panel reads them yet: that is 1.2 to 1.4. The panels stay English and look as before.
- **Key prefix `admin-panel.` and `seller-panel.`** (`PANEL_KEY_PREFIX`). The panels and the site share
  names, and a key is one key in the store. The plan said `admin.` and `seller.`, but the site has 74 keys
  of its own that start with `seller.`, so a key could not say where it belongs. `buildManifest` refuses
  a site or mail key under a panel prefix, and the CHECK `translation_keys_panel_prefix_check` ties the
  prefix to the kind in the database. `areaOf` answers the segment after the prefix.
- **Lists.** Panel messages hold lists; the site's may not. `flattenPanelMessages` names an item by its
  place (`help.steps.0`); `panelMessages(panel, english, texts)` is the way back, for 1.2 to 1.4. It
  walks the English tree, so a text without a translation stays English and an object with number names
  stays an object. The outermost list is one unit: when one text in it has no translation, or the
  translations hold an item the English does not have, the whole list stays English. Pass only texts
  that may be shown.
- **Private.** Panel texts are left out by kind of the public catalogue and the staff preview
  (`CATALOGUE_KINDS`), and of the publish gate, the legal sign-off and the coverage
  (`SITE_KINDS`; `coverage` takes the kinds, so a new caller has to choose). The
  Translations page shows every kind. Its "Site 87% done" is the site alone; the texts left count all
  kinds. The translator file is made for a panel like for any other place (0.6).
- **Which panel texts need a second person** is a list, not the claim-word rule:
  `domain/panel-sensitive.ts`, with key prefixes for seller declarations, certificate decisions and
  money, and one rule for every text about deleting or removing, so new dialogs are covered by
  themselves; the few places whose key does not say that they delete are listed too. The spec also reads
  the English for questions about deleting and payouts. About one text in thirteen. The owner of the project decides what is on it: adding is free, taking away
  needs the owner's word. A renamed section fails `panel-sensitive.spec.ts` until its prefix follows.
- **A new claim word in a panel is a warning**, not a refusal (`hasNewClaim`, `newClaim` in the list and
  in the answer of a save): the status column says so and the bulk Approve leaves the row out. If the
  claim check cannot run, the save is refused as before. The site, mails and pages keep the refusal.
  The list has no filter for such rows yet, and one that needs no second person is Done at once
  (FE-20261225-translations-new-claim-filter).
- A saved panel text moves the version of its own panel only (plan 1.2).
- **Deploy**: migration `20261225178120`, then API and worker, then the sync job at the worker's start adds the
  keys (about 15 s per Market). Translate no panel text before the last old node is gone: a node of before 0.3
  leaves only pages out of the public catalogue.
- **Rollback**: go back by running the older image; the rows stay as they are. Until the newer release is
  back, translate no panel text: the older code has no list of sensitive panel texts, so it would store one as
  checked after one person's save, and it stays so. It also counts panel texts in the "% done" and puts them in
  the translator file. A revert commit is not the same: it is a newer release without panel keys, so its sync
  marks them obsolete, and their translations have to be checked again when they return. `down.sql` fails while
  a panel key exists, because no key is ever deleted.

## The translator's file from the panel (translation plan 0.6)

- **Where**: Content > Translations, menu "Translator file": Download (a dialog) and Upload
  (`/content/translations/import?language=`). Both need `languages.translation.edit`. The list's own
  Export is another file: it holds what the list shows and cannot be uploaded.
- **One part at a time.** A file is made for one language and one place (`kind`), for all of its areas or
  one. `GET languages/admin/translations/file-parts` counts the texts of each part, so the dialog can
  show them. A part above 5,000 texts (`FILE_MAX_ROWS`, the row limit of every import) is made as
  several files: `part=2` is the second one, in key order. Without `part` the API refuses it with
  `batch.too-large` (413). The parts are cut at the time of each download: keys added or removed between
  two downloads can move a text to the other file, which the counts of the upload then show.
- **The API loads one part, never a language.** Export reads the part's rows; import looks up only the keys
  the file names, 500 at a time.
- **The import's safety is as before**: the fingerprint of the English, 10 MiB, 5,000 rows, no formulas, the
  ICU and claim checks, and the version of each text. The panel always sends the file twice: a check
  (`dryRun`) that writes nothing, then the same bytes after the person confirms. Refused rows are listed
  with their reason (the first 200, also as CSV) and left out; the others can be saved.
- **An old file never puts an old text back.** Column I, `Version`, holds the version of each translation when the
  file was made (0: none yet). A row whose translation has another version now is refused as `conflict`, in the
  check and in the save, also when its cell was not touched. Three cases pass: the text is the one already saved
  (`unchanged`); an unapproved AI draft that came in meanwhile gives way to the person's words; and the first words of a text sent
  again by their author while nothing else happened to them (a file saved as drafts first, then as finished). So a
  translator who wants to change a text they already sent downloads a new file. An empty or unreadable version is
  `incomplete-row`.
- **A file without the column works as before** (it was made by an older release, or by a tool such as
  `scripts/ops-data/packs/languages.mjs`): the report and the import's audit row say `withoutVersions`, and the upload page warns when such
  a file would replace or confirm a saved text. The column guards against mistakes, not against a person: who may
  upload may also edit the text in the list. Files of AI drafts have no version, because they never replace a
  person's work. **Deploy:** an old node ignores the column, so send files out after the last old node is gone.
- **Two counts tell what an upload does to texts that are there**: `replaced` (another saved text gives way)
  and `confirmed` (a Draft, or a text whose English changed, is saved as it stands in the file). An
  untouched translation in the file therefore counts as checked by the translator; the Read me says so.
- **A panel is a place too** (`admin`, `seller`), with its own areas. Its texts follow the rules of 0.2: the
  second person comes from `panel-sensitive.ts`, and a new claim word is saved with a warning, counted as
  `newClaims`.
- **An upload is saved in units of rows**, so one that stops (a time-out, a restart) may have saved a part.
  Uploading the same file again is safe: rows already saved count as no change. Measured on a real stack
  (PostgreSQL 16, 4 cores): a file of 5,000 rows is made in 0.5 s, checked in 2.3 s and saved in 21 s. A load
  balancer in front of the panel must wait longer than that (60 s is enough here).
- **The relay**: the upload has the 14.5 MB cap of the other file uploads and its body is read only for
  a request with an admin session cookie; the filters of the download are strict (a bad one refuses).

## Glossaries and draft tools (translation plan 2.1, first part)
- How AI drafts are made and checked, outside the product: [drafts.md](drafts.md). Code: `draft-checks.ts`,
  `draft-job.ts` and `human-review.ts` of `packages/translation-kit`, the glossaries in its `glossary/` folder,
  and `scripts/translation/drafts.mjs`, which only reads and writes files.
- **New check for everybody, `icu.plural-one`:** in Persian, Hindi, Russian and Filipino the plural form `one` is
  used for more numbers than 1, so a `one` that leaves out the number, or writes the digit 1 instead of `#`, tells
  a wrong number. Such a save is refused; words for exactly one go into `=1`, which every language may now add
  even when the English has none. Seven Persian rows of `draft-fa-ar.json` broke the rule and were repaired,
  with eleven Arabic rows that lacked a plural form.
- **Tags and placeholders are compared per plural form**, against the English form of the same name, or `one` or
  `other` where the English lacks it, and for the `one` of the four languages above. A tag moved from one
  branch of a `select` to another is not seen. Before, tags were counted over the whole message: three panel texts have
  a tag in each form, so no language with another number of forms than English (Russian, Arabic, Japanese …)
  could ever save them. A form that drops a placeholder of the English is now refused.
- Texts already stored are not judged again by themselves. An Approve runs the checks, so an older row that
  breaks a new rule is refused there and has to be corrected first.

## Needs human review (ADR-0068 decision 5, 30 December 2026)
- **What it is:** `languages.translations.needs_human_review`. AI wrote the words and a specialist translator reads them in a later
  phase. It blocks nothing: not the import, the approval, the publish gate or the site.
- **Who sets it** (`humanReviewOf`, `needsHumanReview` of `@mondapac/translation-kit`): the server, for every AI draft whose key is in
  `HUMAN_REVIEW_KEYS`, whose English is only the name of a certificate type, or that has the doubt `claim`, `new-claim`,
  `certificate-name` or `meaning`; and the file, with "yes" in the column "Needs human review" (optional; another value refuses the row).
- **Who clears it:** a person who saves other words, or "Mark as reviewed…" (`POST languages/admin/translations/human-reviewed`, approve
  key, 100 texts a call, each at the version that was read; one that changed is skipped). Marking changes no words, status or
  version, writes no history row, and an audit row `languages.translation.human-reviewed` per text. An approval, the same words saved
  again, and the same file uploaded again leave the flag as it is.
- **Where it shows:** the view "Needs human review" with its count, a badge on the row, the count in the status line and per language in
  `translation-list/languages`, the column in the CSV, and "Only texts that need human review" in the translator's file. That file
  comes back through the ordinary upload: the texts the translator changed lose the flag. A text that was right stays flagged
  until somebody marks it (FE-20261230-human-review-in-the-file).
- "Mark as reviewed" moves no version, so an approval or a sync that read the text earlier never writes the flag: only a new AI draft,
  other words, or a new doubt does (`TranslationChange.needsHumanReview`). A new AI draft over a flagged text keeps the flag.
- **A key added to `HUMAN_REVIEW_KEYS` later** flags what is saved from then on. The AI texts stored before need a migration
  like this one.
- **Publish and native review:** the publisher and the signer of a language are two people, in either order: who signed gets
  `languages.native-reviewer-cannot-publish`, who published gets `languages.publisher-cannot-sign`. Both hold the language's row first, so
  the two at the same moment cannot pass each other.
- **Migration** `20261225195000`: the column, a partial index (not in the Prisma schema, which knows none), and the flag on the AI texts
  stored before it, also a consent, cookies or review text whose words are still the AI's after the first of its two approvals.
- **Deploy:** the migration, then every API and worker node, then the panel. An older node runs on the new column but saves AI drafts
  without the flag, and a person's edit there leaves it on; an older API refuses the new field of the publish; an older panel gets 409
  `languages.native-review-missing` when it publishes an unsigned language.
- **Rollback:** the panel, then the API and workers; the older version runs with the column in place. `down.sql` drops the flags for good:
  download the flagged texts first.

### The names of the fixed lists
- **What it is:** a row of `languages.fixed_text_flags` per Market, language and entry (`category:<id>`, `attribute:<code>`,
  `value:<attribute>/<value>`, `tag:<id>`, `certificate:<code>`; callers and the panel use the slug, which an admin can change) with the fingerprint of the words that were flagged. The names stay in
  `catalog` and `certification`, where a save is live at once. A flag counts only while the live name has those words, so an edit
  or an import clears it and neither module has to tell this one. The same words written again have the flag again.
- **Who sets it:** a load of AI drafts, once, through `FIXED_TEXT_FLAGS` (`flag(context, language, refs)`, system actor; refs without a name in
  the language come back as `unknown`); or an admin with the approve key for a whole list, "Mark all as not reviewed", after an import of a file.
- **Who clears it:** "Mark as reviewed" per list (approve key). The call carries the digest of the flagged names that were read;
  409 `languages.fixed-texts-changed` when they moved.
- **Where it shows:** Settings > Languages > a language, "Names that need human review": counts per list and an Excel file of the flagged
  names. The names come from the owners through `FixedListCoverageSource.names`, read outside any unit; 503
  `languages.fixed-lists-unavailable` when an owner cannot answer.
- A flag of a retired entry stays as a row that nobody sees.
- **Migration** `20261225195100`: a new table only. Order: the migration, every API and worker node, then the panel. `down.sql` drops the flags for good:
  download the names first.

## AI drafts (translation plan 2.1, second part; ADR-0068 decision 5)
- **What it is:** a translation with `author_kind = 'ai'`, a model and a run, no author account, always status
  `draft`. It is live only after a person approved it: `translations_ai_approved_check` ties `reviewed` to
  `approved_by_account_id`, whatever the kind of the text. An ordinary draft (`asDraft`) has a person as author.
- **How it comes in:** only by `POST languages/admin/translations/import` with `aiDrafts: true` and the file of the
  draft tools ([drafts.md](drafts.md)). The server sets the author kind; the ordinary import refuses such a file by its
  column names, and this one refuses a translator's file. Marks are read as untrusted: the server adds its own doubts
  (`recheckDraft`, claim words) and a file can take none away. Unknown marks are refused.
- **A person's work wins:** a draft never replaces a text that a person wrote (also when its English changed), nor
  AI's words that a person approved for the present English (`kept`). A newer draft replaces an older draft.
- **Who approves:** one person with `languages.translation.approve`, also a sensitive text, because the author is no
  person. **Two different people** for `consent.`, `cookies.` and `review-policy.` (`TWO_PEOPLE_KEY_PREFIXES`,
  coordinator, 25 Dec 2026): the first approval takes the text over as that person's and leaves it in Needs approval.
  A person's own translation of these texts is sensitive too, so it also waits for somebody else. The migration
  sends the ones that a single person made live back to Needs approval.
- **Who edits becomes the author:** a changed draft is an ordinary save. The same words saved again are refused
  (`translations.ai-draft`: approve them instead). When the English changed after the draft came in, there is no
  draft to approve: a person may save the words again as their own (Enter in the open cell), or a new draft run replaces them.
- **A translator's file approves nothing:** AI's words in it stay what they are (`unchanged`), and the words of an
  AI draft that another text replaced since the file was made are refused (`ai-draft`, `earlierAiTexts`).
- **The history** keeps model and run in each revision of a draft (`changed_by_kind`); the import's audit row says
  `author: ai` and who uploaded the file. The uploader is responsible for the file: the server cannot prove that
  a model wrote it, so one person with both permissions could upload their own claim text as a draft and approve it
  (judged acceptable by Hassan, 25 Dec 2026: the team is small). To look for it, compare the actors of the audit rows
  `languages.translation.saved` with `author: ai` and `languages.translation.approved` of the same target.
- **Admin panel:** the drafts stand in the view Needs approval with the badge "AI draft", their doubts and the note
  of the second reading (plain text, a model wrote it). Filter "AI draft with a doubt". The dialog shows the words
  before the approval; the list's bulk Approve leaves AI drafts out,
  "Approve AI drafts…" takes them (next section). Upload: "What is in the file?" › AI drafts.
  A file of AI drafts sent as a translator's work (only the column of the language is missing) is checked again as
  AI drafts by the page itself, which says so. Never the other way: that a person did the work is for the person to say,
  so the page only names the other choice.
- **Deploy:** the migration when nobody edits languages, then every API and worker node, then the panel. Import no
  AI file and let nobody translate before the last old node is gone: an old node shows a draft without its
  marks and would still take a consent, cookie or review-policy text from one person.
- **Rollback:** the older image can run on the new tables. It takes an AI draft for an ordinary draft: it never
  shows it to a buyer and cannot approve it, and a save over it fails on `translations_author_check` (nothing is
  lost or made live). After the first AI import there is no way back but forward: drafts and their history cannot
  be deleted, and `down.sql` always refuses.

## AI drafts approved together (translation plan 2.1, third part; ADR-0068 decision 5)
- **What may go together:** every AI draft (project owner, 26 Dec 2026): the whole language, one kind
  (`kind`), or one area of a kind (`kind` and `area`). An area without its kind is refused, because the same name can stand in
  two kinds. Without a kind it is every kind in the account's scope. Doubtful and sensitive texts are among them.
- **The rule of the approval** is the one of a single approval (`checkApproval`): every check of the server runs
  again and the stored marks are not trusted. A draft that it refuses (its English changed, a new claim word on the site) stays
  a draft and is counted as `refused`.
- **How:** `GET languages/admin/translations/ai-draft-parts` (areas and counts), `GET …/ai-draft-sample` (at most
  5,000 texts, a sample of 20 and a digest), `POST …/approve-ai-drafts` with that digest. The digest names each text
  at its version, so nobody approves another set than the one the sample came from: any change answers
  `translations.conflict` and the person reads a new sample. The digest also picks the sample; at least 10 of the 20
  are doubtful or sensitive texts, when there are that many. More than 5,000 are approved in rounds.
- **What the person is told:** how many texts have a doubt, and how many are about money, certificates or claims, and
  deleting (`domain/draft-subjects.ts`; one text can count twice). It helps a person to decide and gates nothing.
- **Two people:** for `consent.`, `cookies.` and `review-policy.` this is the first of the two approvals. The answer
  counts them as `waiting`, and somebody else approves each of them in the list.
- **Protected email texts** (`needsApprovalCode`) take one two-step code for the whole approval, bound to the digest. They
  are written first, in one unit with the code: without a valid code nothing at all is approved.
- **Correcting later:** the filter "AI text nobody has edited" (`unedited=yes`) lists AI's words that are live and that
  no person changed. A text leaves it when somebody edits it. It also holds AI drafts approved one by one. A
  correction of a sensitive text still needs somebody else's approval, and until then the site shows English for it.
- **The record:** each text has its own `approve` row in the history with the person's account. The audit log gets
  one row `languages.translations.approved-in-bulk` per unit of at most 200 texts, with how many were approved or
  wait, how many were doubtful and sensitive, the two-step code used, and how large the sample of the whole approval
  was (do not add up the samples). Each protected email text also gets the row of a single approval,
  `languages.translation.approved`, which names the code.
- **Load:** the checks take about 25 ms for 1,000 letters of text. They give way to other requests every 25 ms, and one
  request reads at most 10,000 drafts. Measured on 26 Dec 2026: 3,342 texts, sample 4 to 5 s, approval 11 s; another
  request waited 48 ms at most.
- **A stop on the way** (a lock, a lost connection) leaves the units written so far approved, each with its audit row.
  The panel says "Some texts may be approved already" for every failure that is not known to come before the first text.
- **Permission:** `languages.translation.approve`, within the account's scope. In the panel: "Approve AI drafts…" on
  CMS › Translations. The server cannot know that the person read the sample; the tick is their word.
- **Deploy:** every API node, then the panel: an older API refuses a request without an area. No migration.

## The Languages page with three columns (translation plan 1.7)

- **Settings › Languages** has a column each for Website and emails, Seller panel and Admin panel. A cell shows the
  state and "N checks left", both from `GET languages/admin/language-surfaces`, and links to the page of that
  language and surface. The old percentages ("Coverage") are gone from the page and from the relay. When the
  surfaces cannot be read, the page says so and the list still works.
- **One language, one tab per surface**: `/settings/languages/[language]?surface=seller-panel` or `admin-panel`; any
  other value opens the site's tab. English has no panel tabs, because it is always published there.
- **Publish and "I saw the pages" stay off** for a panel that cannot show a draft: `PANEL_PREVIEW_READY` in
  `apps/admin/src/languages/types.ts`, one value per panel; both are on since plan 1.4. Such a panel says "Waiting for preview"
  in the list. This is only the page: the API would still publish. Turn off always works.
- **Translators**: Add, Change and Remove limit. The person comes from the team list, so the card needs
  `identity.admin-account.view` to add someone and to show names. Your own row has no actions. The confirmation of a removal says
  what follows for a translator (no access) and for a person who manages languages (no limit).
- **History** in the list page asks "Where", because each surface has its own history.
- **Speed**, measured on 25 Dec 2026 on a local stack: 37,528 active texts, 12 languages, every text translated
  (450,336 rows). `language-surfaces` took about 0.55 s, the whole page about 0.7 s, a panel tab about 0.3 s.

## Legal pages in English only (translation plan 3.3, ADR-0068 decision 7)

- **Nobody translates a legal page.** `terms`, `privacy`, `cookies` and `seller-terms` (`LEGAL_PAGES`; a contract
  test keeps the list equal to storefront's pages with `legal: true`) are read in English in every language.
  Storefront hands their words to translation no more. The migration made the `legal.` keys and
  translations saved before obsolete, and a CHECK keeps the keys so: nothing counts, saves, approves or
  serves them; the list shows one that had a translation as no longer used, as for any dropped text. The manifest refuses a text of the code under `legal.`.
- **One sign-off for the Market** (`languages.site_legal_sign_offs`, insert-only, the newest counts): the
  lawyer's name, the date, the PDF (at most 5 MiB, malware-scanned when a scanner is configured) and the
  SHA-256 of the published content of every legal page. It counts for every language, one added later too.
  When one page changes (a word, a link, a button, a picture or the order), that page reads `english-changed`
  and the check is open until a new sign-off. The old content put back is signed again.
  Not in the hash: the page's search description (`seo.description`, its own second admin and code) and the
  words of the code around the text (page name, the "English only" line, the cookie settings link).
- **The gate asks the owner, it keeps no copy.** `LEGAL_PAGE_ENGLISH` (platform/languages/legal-page-english.ts) is
  bound at start to legal's `LEGAL_PAGE_VERSIONS`, the same read a seller's acceptance uses. When a page cannot
  be read the pages show `unavailable`, the check is not done and nothing is signed.
- **A sign-off is refused** while a page is not published (`languages.legal-english-missing`), and when the content is
  not the one the admin was shown (`languages.legal-english-changed`): the gate answers `legalVersion` with
  each page's version and date, the sign-off sends it back, and it is compared before the file is stored and
  again before the row is written.
- Routes: `POST languages/admin/legal-sign-offs` (protected manage key; the large-body parser and the relay's
  7200 kB cap are for this path only) and `GET languages/admin/legal-sign-offs/:id/file` (view key; PDF
  attachment, `nosniff`, sandbox CSP). Audit action `languages.site-legal-sign-off.added`.
- **The buyer site** shows one line in the buyer's language above a legal page (`info-page.english-only`); the text
  under it has `lang="en"` and `dir="ltr"`. The sentence `info-page.english-only-links` follows each consent that
  links to a legal page: create account, email code, Google and Facebook, checkout, seller sign-up, the sign-up popup. In English
  nothing is added. Both texts are on the people-only list. A new consent that links to a legal page needs
  `EnglishOnlyLinks` too.
- **Deploy.** Migration, then every API and worker node, then at once the admin panel (the old panel cannot open the
  page of a language with the new API), then the site. A legal page published while a worker of the old
  release still runs leaves a delivery that is retried (10 times in about 3 hours, then dead with an alert);
  a new worker skips it, and nothing is lost. Every
  language needs the new sign-off before its next publish; a published language stays published.
- **Rollback.** The older release reads "English missing" for the legal pages and cannot sync them while the CHECK
  stands. To go back for good, export `site_legal_sign_offs`, run `down.sql` and publish each legal page again.
  The old sign-offs (`languages.legal_sign_offs`) are kept and not read;
  FE-20261225-drop-translated-legal-sign-offs removes them.

## Claim words judged again (translation plan 0.7, ADR-0068 decision 1)
- **Why:** claim words are looked at when a text is saved or approved. A longer list, or a language whose
  `claimWordsCovered` turns `true`, says nothing about the texts that are live already.
- **What it does** (`application/claim-rejudge-flow.ts`): after every key sync, so at each worker start and daily, every
  Reviewed text of the site, its mails and its pages is judged again in each covered language, also one
  that the Market has removed. A text goes back when it is sensitive now and has no approver, or when it makes a
  claim that its English does not make, whoever approved it (`judgeReviewed`). English is shown meanwhile.
  - A person's text becomes Needs approval. With a new claim it cannot be approved as it stands: it has to be written
    again, as with a new save.
  - An AI text that one person had approved becomes a draft again: with a new claim (doubt `new-claim`), and when
    its key has joined the texts that need two people. A text taken back keeps or gets its "Needs human review".
  - Panel texts stay: there a new claim word is a warning that the list works out each time.
- **The record:** a history row `rejudge` by `system`, an audit row `languages.translation.taken-back`, and the log line
  `languages.stored-claims-judged` with the counts.
- **The publish gate waits:** "Claim words" is done only when the running release has judged every text
  (`translation_release.claims_release`). So it is open for a moment after each deployment, and stays open when
  the job fails. A save or an approval on a node of an older release takes the note back, so the gate closes until the
  next run; one during a run makes that run start again (`older_saves`), and after three
  such runs the log warns `languages.stored-claims-not-noted`. A language that is published stays published.
- **To turn a language on:** the steps at the end of claim-words.md, the flag in
  `domain/supported-languages.ts`, the generator. Nothing else: the worker of that release does the judging.
- **Deploy:** migration `20261225186000`, then API and worker. A node of the release before judges a save with its own
  lists, so when the last old node is gone, restart one worker (as for the key sync). Do it before a
  language is published for the first time after a change of the lists.
- **Rollback:** the older image runs on the new column and rows. An image from before 0.7 does not take the note
  back: before the newer image runs again, `UPDATE languages.translation_release SET claims_release = NULL`. `down.sql` refuses once a text was taken back,
  because the history is never deleted.

## Texts cut into several keys (email texts plan PR 0.1, 25 December 2026)

- `TranslationManifestSource.moves()` names old keys whose text now stands under several keys. The key sync
  takes those keys first, in one batch, and `application/key-moves-flow.ts` writes the cut translations with the status,
  author, approver, AI mark and times of the old row, plus the history they earned (saved, then approved). The
  report and the log line have `carried`. Each text that is cut is a unit of its own. The history rows of a copied text
  are copies with the old row's time; the audit row `languages.translation.carried-over` says when the system copied
  it and from which row.
- Today the only moves are the 25 mail bodies (PRs 0.1 and 0.3): docs/modules/notifications/mail-texts.md.
- `draft-fa-ar.json` has the part keys of the first 19 mails (PR 0.1). Pieces whose English changed since the draft (the refund note, how to
  collect a pickup order and its button) were left out: they were refused at every import already.

## The seller panel in its languages (translation plan 1.3)

- **Which language**: a staff preview, else the language of the account, else the browser's choice from the sign-in
  page (cookie `mp-language`), else English; only a language the panel has published counts. Code:
  `apps/seller/src/i18n/panel-language.ts` on `PanelLanguageSource` of `@mondapac/panel-server/languages` (1.4 reuses both).
- **Reads**: the public list and the sign-in texts are kept 5 s in the panel server and shared by everybody. The
  panel's own texts are private: every page asks the API with the user's session and the known ETag, and a
  304 answers with the kept texts. They are never sent without that session, and never put in the site's
  catalogue. The calls carry the proved address of the visitor (ADR-0037), so the 120 a minute count per visitor.
- **A failed read** shows the last good public answer (languages, sign-in texts, preview) for 5 minutes at most, then
  English, with the log line `panel.languages.read-failed`; the API is asked again after 2 s. A 404 ends what is
  kept at once, and an answer to one visitor over their limit (429) is never given to another. The signed-in
  texts are English at once. A text without a live translation is English too; never a key.
- **Preview of an unpublished language**: `POST languages/admin/preview {language, surface: 'seller-panel'}` answers an
  address on `allowedOrigins.seller`. The rules are those of the site's preview above, with the surface in the row: a link
  or a cookie of one surface is unknown to the other. The panel's side is
  `languages/seller/preview` (`redeem`, read, end), called by the panel server only, `/language-preview` and
  `/language-preview/exit`, and the bar on every page. It shows words only: the person signs in there with a
  seller account as always. In Settings, Languages: a language, Seller panel, Preview.
- **Saving preferences with "Default" failed before** (400): the body check refused `null`, which the panel sends for the
  default time zone or language. Fixed here with a test.
- **Texts outside the pages** (30 December 2026). The manifest is the route `app/manifest.webmanifest`: a browser asks for it
  without cookies, so the page's link names the language (`?lang=fa`) and the route reads only the public sign-in texts
  (`panel.app`). The words of the service worker (`app/sw.js`) are private texts: they follow the session, and
  without one the route is an error, so that a phone keeps its words (docs/modules/notifications/web-push.md). A new exclusive cashback is saved under the name of the language it is made in;
  the API takes the two joiners (U+200C, U+200D) in a promotion's name, which Persian and Hindi spelling needs.
- **An unknown address** is the not-found page inside the panel (`app/(shell)/[...missing]`). A missing build file or
  `/favicon.ico` never reaches it: `MISSING_FILES` in `next.config.ts` makes it a plain 404, else a tab open during a release
  would get HTML for its old script and wait without end.
- **Stays in English or in the language of the data**: the licence and details statements a seller ticks when submitting (legal words of the
  API, recorded by version) and the Seller terms themselves, which the submit page says in another language (FE-20261225-seller-panel-english-leftovers); what staff and sellers typed; names in the
  catalogue and certificate types without a translation of their own. Errors go by their code; no page prints the
  English sentence of the API.
- **Deploy**: migration `20261225186515` (one column with a constant default), all API nodes, then the panels. Infrastructure
  logs in front of the seller panel must drop the query of `/language-preview` (a one-time token, valid until used,
  one hour at most). The Market needs `allowedOrigins.seller`, or Preview says that it is not set up.
- **Rollback**: turn the seller panel's languages off, then the panel, then the API. An older API takes any preview row for
  the site's, so end the running previews first (they last an hour); `down.sql` drops the column.

## The translations of an edited mail (email texts plan PR 1.3, 26 December 2026)

What a mail says and when its translations are kept: [mail-texts.md](../notifications/mail-texts.md), "Translations". Here:

- `translation_keys.english` and `fingerprint` hold the **English in force**. While an admin's text of a mail is in force the key is
  `edited`, and `code_english` and `code_fingerprint` hold the code's own words (null for a paragraph the admin added). A release writes only those two, so
  it moves no translation. A key that leaves the code becomes Obsolete, which ends its edit.
- `mail_text_syncs` has the last revision of each mail that the keys follow, and whether its text was in force. It is what makes late and
  repeated deliveries harmless.
- `syncMailText` (facade, rule `system`) takes the same Market lock as the release sync. A worker of an older release than the
  recorded one answers `older-release` and changes nothing: the event is tried again and the hourly job repairs it. `notifications` calls it; this module never imports `notifications`.
- `application/judge.ts` is the one entry to the checks of a text. It adds what the list of mails knows (`platform/mail/texts/translation-rules.ts`)
  to the pure rules in `domain/`. The first release with these rules judges the stored translations of the mails again: a
  protected one that only one person stood behind waits for approval, and one that breaks a rule is taken back.
- `POST languages/admin/translations/approve` takes `keys` instead of `key` and `expectedVersion` (up to 100, all or none, the same
  English and the same translation), and answers `rows` beside `row`.
- The public catalogue answers no fingerprints: `follows` is only for the mails.
- A key sync that has not finished answers `catalogue-behind`, in the same way.
- An AI draft of a mail that one person approved **before** this release stays live, also where a code is asked for now: no list says which
  approvals had one. Before a language is published for the first time after this release, look through the Reviewed AI texts of the kind `email`.
- **Rollback**: the image of the release before may be started again without a down. A newer release without this code may not while a mail is
  edited: its key sync would write over the admin's words and fail on an added paragraph. Return every email to its default first and wait until
  no key is `edited`. `down.sql` refuses while an edit is in force or a `follow` revision exists.

## The admin panel in its languages, part 1 (translation plan 1.4)

- **As the seller panel** (1.3, above): the same choice of language, reads, fall-back to English and preview, on the shared
  code of `@mondapac/panel-server`. The admin's own files are `apps/admin/src/i18n/*`, `app/language-preview/*` and
  `src/auth/sign-in-language.tsx`. An admin picks the language in the account menu, in Profile or on the sign-in page;
  nothing is offered until a language is published for the admin panel.
- **Preview**: surface `admin-panel`, routes `languages/admin/preview` (read, `redeem`, `end`) beside the start route, called by the
  panel server only. The link opens in the panel the admin is using, so the preview covers every tab of that browser until
  Exit in the bar, which is always English. Words only: it gives no session and no permission. Signed in, only the admin
  who started it sees it (`startedBy` in the read): a link sent to a colleague must not put drafts nobody approved on the
  buttons that colleague decides by. The sign-in page shows it to whoever has the cookie. The seller panel cannot compare
  the two accounts (FE-20261226-seller-panel-preview-starter).
- **What reads in the language now**: the shell, sign-in, account, dashboard, Analytics, orders, shipments, invoices, refunds,
  delivery costs, customers, disputes, payouts, wallet, commission, tax strategies, price holds,
  work queue and notifications. Part 2
  (1.5: catalogue, certificates, sellers) and part 3 (1.6, below) do the rest. Publish no language of the admin panel
  before all three parts are released.
- **Zone names**: `zoneLabel` in `apps/admin/src/shared/format.ts`; `When` builds the day and the time apart, never by splitting a text.
- **Stays in English**: what people typed. Names of countries, codes a courier sends and the bare 404 have texts since
  30 December 2026 ("Words for codes" in docs/design/panel-languages.md).
- **Deploy**: no migration. All API nodes first, then the panels. Logs in front of the admin panel must drop the query of
  `/language-preview`. The Market needs `allowedOrigins.admin`, or Preview says that it is not set up.
- **Rollback**: turn the admin panel's languages off, then the panel, then the API.

## The admin panel in its languages, part 2 (translation plan 1.5)

- **What reads in the language now**: attributes and attribute sets, brands, business activities, categories, products and
  their form, import, tags, variants, certificates, diet and offer review, photo studio, storefront listing, delivery
  choice, change requests, and sellers with their page (the GST card too).
- **Names typed per language** (a category, a tag, an option, a unit): the page's language, else English, else the first
  one (`localizedEntry`). Before this they followed the Market's default language. Tags fall to that language before any
  other (`nameIn` in `apps/admin/src/shared/localized.ts`).
- **What an admin writes per language** (names in a form, a variant label, the product text) still opens in the
  Market's default language, and "Write with AI" still gets the names in it: it writes that text.
- **The Food facts card and "Write with AI"** get their words from `catalog.productForm.food` and `.writer`
  (`product-form/form-copy.ts`); `kit-words.spec.tsx` holds them equal to the English of the kit.
- **File sizes** come from `apps/admin/src/certificates/file-size.ts` for all of these pages.
- **Saved filters**: `sales-lists.saved.summary-sort-order` ("Sorted by {field}, {order}") takes the place of a comma in
  the code, so a language can write its own.
- **Stays in English**: the column heads of an exported file; a product text shown to a reviewer in the language it
  was written in; the lines about missing details in the preview of an email to sellers, because the email is English.
- **Deploy**: no migration, the panels only.

## The admin panel in its languages, part 3 (translation plan 1.6)

- **What reads in the language now**: Content (pages, menus, sliders, popups, blog, footer, showcases), Marketing, promotions,
  coupons, free delivery, memberships, points, referrals, reviews, SEO, Settings, Team and roles, Help, translations, AI
  settings and the security centre: dates, numbers, lists, names per language and the direction of every table and preview.
- **The choice of language** shows by itself as soon as a language is published for the admin panel (part 1). This part
  publishes none and changes no English word.
- **Names of the membership builder's library** (pieces, their fields and choices) come from the API in English.
  `memberships/builder/library-names.ts` gives them the words of `memberships.builder.library-names`; the English panel keeps
  what the API says, and so does a piece the panel does not know yet. A new piece in the API needs its words there.
- **Weekly hours** of a promotion: `promotions/hours-words.ts` (the sentence, and the `copy` of `WeeklyHoursFields`).
- **Names of areas**: `areaNameIn` (`service-area-names/types.ts`); the default language of the Market stands for a missing
  one. Categories in Content: `categoryNameIn`.
- **Drag and drop**: the hidden instructions of a dnd-kit list are `screenReaderInstructions`, or they stay English.
- **Stays in English**: FE-20261226-admin-panel-english-leftovers; what buyers read (previews, email texts) keeps its own language.
- **Deploy and rollback**: only the panels; no migration, no API change. As part 1.

## Which emails have a translation that is behind (email texts plan PR 1.6)

`LanguagesFacade.outdatedMailKeys(context)` gives, for each email key, the added languages with at least one translation in the state
Changed: one grouped query for the whole list of emails. Null when it cannot be read; the caller then leaves the sign out.

## Starting languages (project owner, 30 December 2026)

- What it does: a new Australian installation, and an existing database after its next update, gets Persian,
  Arabic, Chinese and Hindi with their texts, without an upload. `config/language-seed/AU.json` names the
  owner's order (his own words), the languages and the surfaces: the site and the seller panel in all four, the
  admin panel in Persian and Arabic. A Market without a file starts with its default language alone.
- The texts are `config/language-seed/texts/<language>.<kind>.json`, by the fingerprint of the English (or by
  key where the words differ), with the model, the run, the doubts and what a specialist should look at later.
  `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/translation/language-seed.mjs add --language fa <drafts.xlsx>`
  puts the files of `drafts.mjs package` into them; `... missing` says what a language still lacks.
- **Before a release:** run `missing`. The gate needs every text, so a release with new English and no
  translations leaves a **new** installation with these languages as Drafts. A language that is published
  already stays published, and people see the English of the new texts.
- The worker job `languages.seed-starting-languages` (at start and every five minutes) waits until the keys are
  those of the release, then writes in units of 200 and stops after 8 minutes; the next run goes on. The first load
  takes one to two minutes; a run with nothing to do some seconds. It shares the worker's lane of long jobs, so
  another long job (an import) may wait for up to 8 minutes during the first load.
- After a full run the same process looks only at the kinds `page` and `email`: their English can change while it
  runs. The other texts change only with a release, which starts a new process.
- The rules it goes through are those of a save and of an AI file (`judgeSave`, `recheckDraft`). A text they
  refuse is not written and its key is in the log (`languages.seeded-texts-refused`).
- It fills what is missing. While a surface was never published it also replaces an AI draft nobody approved. It
  never touches a person's words, an approved text, or a language that a person turned off or removed. It never
  publishes a language that an admin removed and added again, and gives no "Pages seen" tick back that an admin
  took away: from then on both are the admin's to do.
- The record: the text's author is the AI, `approved_by_order` holds the order's name, and the revision has the
  kind `order`. Languages and their history have `added_by_order`, `updated_by_order` and
  `changed_by_order`. Audit rows are those of the system actor. "Needs human review" is set by the same rule
  as for an import.
- Publishing goes through `changeLanguageState` and `changePanelLanguageState`, once per surface. The system
  passes `withoutNativeReview` and the audit row says `nativeReviewed: false`. "Pages seen" of a panel comes from
  `releaseCheck` in the file: who looked at which pages, in words. Without it no panel is published.
- `order.beforeLegalPages` holds the owner's decision of 30 December 2026: the site's languages go live before the
  four legal pages, which stay in English and unsigned. Only an order of the system may pass that one check;
  with null there the languages wait for the pages. The audit row says `legalPagesSigned: false`. An admin cannot do this.
- The names of the fixed lists (categories, attributes, values, countries) come from
  `config/catalog-seed/names/AU.<language>.json` through the catalog job `catalog.add-starting-names`. It gives
  each name once, as a revision of the kind `seed`; a name that an admin changed or took away stays so. It waits
  until every certificate type has claim words in the language, and it leaves a category or an attribute alone while
  a system request about it is open, so that a rejected change can still be put back. The entries on
  the `review` list of the file get "Needs human review" right after they are written, and only then. If that
  mark cannot be set, the log says `catalog.starting-names.not-flagged` and an admin can set it by hand.
- Rollback: the release before can read and write these rows. The migration's `down.sql` refuses once the languages
  were loaded, so that no person's name is put on what the owner ordered.
