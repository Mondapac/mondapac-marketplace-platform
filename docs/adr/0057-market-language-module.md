# ADR-0057: Market Language Module

**Status:** Accepted — 2026-12-05, on the project owner's decisions of 5 Dec 2026 (design thread
of the admin language module, W3; design v7 approved and "build" given at 22:13Z). Reviewed on
2026-12-05 by Mohammad (software-architect), Ali (cto) and Hassan (security-tester): approved with
no blocking finding; their suggestions are applied in decisions 4, 8, 10 and 13 and in the
Consequences.
**Amends:** ADR-0042 decision 4 (for the state of a buyer language only); ADR-0002 (where a
Market's supported languages are held and how a language is tagged)
**Amended by:** ADR-0068 (twelve languages from one generated list, decision 2; publishing per
surface, decisions 5 and 7; a second person in the panels only for sensitive texts, and legal pages
in English only, decision 8; new claim words in panel texts, decision 9; caching of guest pages,
decision 10; a guest picker behind a switch and translated panels, decision 11; AI drafts that a
person approves, decision 12)
**Relates to:** ADR-0026 (versioned settings rules: version, insert-only history, audit, safe
value), ADR-0018 (permissions, step-up), ADR-0019 (AI stays off for translation), ADR-0046 (product
text entered in English only), ADR-0049 (super list kit); `docs/features/09-internationalization.md`
INTL-01, INTL-10, INTL-11, INTL-13, INTL-14; owner decisions N1 to N4 and D1 to D6 of the buyer
i18n plan v3 (25 Oct 2026)

## Context
The buyer site was built ready for more than one language (wave W2): the account page has a
Language card, the customer profile stores a language, and the site sets `lang` and `dir` from it.
The admin side that adds, translates and publishes a language (W3) was never built, so
`publishedLocales()` always returns `['en']` and the card stays hidden.

What exists today (main fd2774c) is inconsistent:

- Languages are hard-coded in four places: `identity/domain/customer-language.ts`
  (`CUSTOMER_LANGUAGES`, which also accepts an unpublished language),
  `sellers/domain/area-name-languages.ts` (`AREA_NAME_LANGUAGES`), the web account settings
  (`LANGUAGE_NAMES`) and `apps/web/src/i18n/locale.ts` (`RTL_LANGUAGES`).
- `config/markets/AU.json` says `defaultLocale: "en-AU"` and `supportedLocales: ["en-AU"]`, the
  catalogue stores texts under region tags (`en-AU`), and the buyer site, the profile and the
  message files use bare codes (`en`, `fa`, `ar`).
- The catalogue has two text-pick functions (`catalog/infrastructure/locale-pick.ts` and the pick
  in `prisma-sell-unit-labels.reader.ts`). Neither maps `en` to `en-AU`, and both fall back to the
  first key in sorted order, which can show Arabic where English is expected.

ADR-0042 decision 4 says every new platform-level, admin-editable Market setting goes into the
`settings` store. The state of a language looks like a setting, but it is not one value: it comes
with a translation store, per-row review, a publish gate with sign-offs, a staff preview and a
versioned catalogue that the site and the mail flow read. None of that belongs to `settings`.

## Decision
1. **A `languages` module owns buyer languages.** A new module `languages` (schema `languages`)
   owns the supported-language registry, the state of each language per Market, the translation
   store and the publish gate. Other modules read it through their own ports and never import it;
   `languages` imports no module. This amends ADR-0042 decision 4 for the state of a buyer
   language only: it is not a row in the `settings` store. The ADR-0026 rules still apply to it:
   expected version on every change, an insert-only history, an audit action, a domain event
   through the outbox, and a safe value (decision 6).
2. **Supported languages are a registry in code.** The platform keeps one list, in code, of the
   languages it is technically ready for: code, native and English name, direction, font, CLDR
   plural forms and whether the Stripe card field supports it. An admin picks only from this list;
   a language with a new script is a one-off technical change. The four hard-coded lists of the
   Context, and the catalogue's `supportedLocales`, are replaced by this registry and the per-Market
   state (build phase 3).
3. **One tag rule.** A text is keyed everywhere by the bare language code (`en`, `fa`, `ar`):
   message files, translation rows, catalogue texts, the customer profile, area names and mail.
   A region tag (`fa-AU`) is built only when formatting money, numbers and dates with `Intl`,
   from the language code and the Market's country; it is never a storage key. Latin digits and
   the Gregorian calendar stay for every language (D3).
4. **One pick function.** A single shared `pickText(texts, requested, marketDefault)` returns the
   requested language, else the Market's default language, else nothing; never "the first key in
   sorted order" and never an empty string to a buyer. It replaces both catalogue pick functions.
   Catalogue texts stored under `en-AU` are moved to `en` by a reversible data migration, and
   `config/markets/AU.json` moves to `defaultLocale: "en"` (build phase 1). The Market's default
   language stays in `config/markets/` as `defaultLocale`, because it is part of the Market's
   identity and is never turned off; only `supportedLocales` is removed there (build phase 3),
   since the other languages and their state live in `languages` (decision 5).
5. **Per-Market state in the database.** Each Market's languages, with their state, live in the
   database, not in `config/markets/`. States are `Draft`, `Published` and `Turned off`; there is no
   `Archived`, and a Draft that was never published can be removed (its translations stay in
   history). The Market's default language (English for Australia) is always `Published` and
   cannot be turned off. "Ready to publish" is not stored; the gate computes it.
6. **Safe value is English.** If the language list, the state or the translation catalogue cannot
   be read, every reader (the buyer site, mail, profile) uses the Market's default language. A
   text that is not reviewed is shown in English, never blank.
7. **Transitions and permissions.** Keys: `languages.language.view`, `languages.language.manage`
   (protected), `languages.translation.edit`, `languages.translation.approve`.
   - Add a language: `Draft`, with `manage`.
   - Publish (`Draft` or `Turned off` to `Published`): only with a green gate, checked again on the
     server, and an in-place TOTP step-up (no sign-out). The person who signed the native reviewer
     sign-off cannot publish the same language.
   - Turn off (`Published` to `Turned off`): mandatory reason, **no** TOTP, and an immediate alert to
     the Market's senior admins (owner decision Q3, 5 Dec 2026; turning off is the safe direction).
   - Every transition checks the expected version, writes history and audit, and emits an event.
     Every change is refused in an acting-as (Login as Seller) session.
8. **Translation review is one person, except sensitive text.** A translator with
   `languages.translation.edit` saves a row; when the automatic checks pass it is reviewed at once
   and, for a published language, reaches buyers within seconds, with no release step. Only
   sensitive rows need a second approver with `languages.translation.approve` who is not the
   author: rows that contain a word from the language's claim-word list (halal, allergens, gluten
   free, organic and the like) and legal-page text. Until approved, a sensitive row is shown in
   English. A native reviewer signs off once before a language's first publish (owner decision,
   5 Dec 2026). Each translated legal page also needs a lawyer sign-off recorded with the lawyer's
   name, the date and the approval file; the sign-off is void when the English text of that page
   changes, and the gate is red again until it is signed anew.
   **Amended 30 December 2026 by ADR-0068 decision 5:** the native sign-off is no longer required for a
   publish. Who publishes without it says so, and the audit row keeps that. The publisher and the signer
   of one language are still two people.
9. **Translations are data, per Market.** English source text stays with the code; a build-time
   manifest in a shared package lists every key with a fingerprint of its English. Key sync is a
   release step (database advisory lock, only a newer release, removed keys become `Obsolete`, no
   translation is deleted), not something each API instance does at start-up. Translations are
   kept per Market; a new Market may copy them from another. Every save parses the ICU message and
   must keep the same placeholders and types, the same `select` branches, every plural form of the
   language and exactly the rich-text tags of the English; any other HTML, control characters and
   bidi controls (U+202A to U+202E, U+2066 to U+2069) are refused. The claim check runs on every
   translation and fails closed. Translations are rendered escaped, never as HTML.
10. **Reading on the buyer site and in mail.** The site reads the published list and the catalogue
    version with a time to live of at most 5 seconds, and caches catalogue bodies by (language,
    version), so turning a language off reaches every instance within seconds. Once a second
    language is published, every response that carries a buyer session cookie is
    `Cache-Control: private, no-store`, and a test proves a signed-in buyer's translated page never
    reaches a shared cache or a guest. A staff preview of a Draft language uses a token minted by
    the API, bound to the admin, Market and language, valid one hour and single use; the site
    swaps it for an HttpOnly, Secure, SameSite=Lax cookie, drops it from the URL, and sends
    `Referrer-Policy: no-referrer`. The preview changes the language only and grants nothing else;
    ending the admin's session or removing the permission voids it. Mail reads the buyer's profile language at send time; it is
    used only if published and the rows are reviewed, else English.
11. **Who sees which language.** Guests and Google always see English and URLs carry no language
    (N1, re-confirmed 5 Dec 2026); a buyer picks a language only in the profile (N2), and the API
    refuses on the server a language that is not published (mail checks it again at send time,
    decision 10). Seller and admin panels and their mail stay English.
    Stripe receipts, invoices and tax documents stay English.
12. **AI is not on this path.** Translation starts with a translator XLSX export and import; an AI
    draft is a future item (`FE-20261205-language-ai-draft-translation`) that follows ADR-0019 when
    AI is switched on.
13. **XLSX import and export are untrusted files.** Import caps the compressed and expanded size
    and their ratio, the number of parts, rows and cell length; it parses as a stream with no
    entity expansion or external references, refuses files with macros, and refuses a row whose
    English fingerprint changed since export, or whose translation changed since export (25 Dec 2026,
    the file's Version column; a file without it is taken and marked, exceptions in the module's notes). Export neutralises formulas (a cell that starts with
    `=`, `+`, `-`, `@`, a tab or a carriage return gets a prefix). The turn-off alert to senior
    admins is rate-limited per Market so repeated turn-offs cannot flood their mail.

## Consequences
- One place answers "which languages does this Market offer", and adding a language needs no
  release; a language with a new script still does.
- The `en-AU` / `en` mismatch and the sorted-first-key fallback go away; the data migration of
  phase 1 needs Mojtaba's (database-designer) review like any migration.
- `settings` stays small; two kinds of admin-editable state now exist side by side (the `settings`
  store and `languages`), and the reason is recorded here.
- `languages` adds four permission keys, one of them protected, and new tables whose columns go
  into `test/db/expected-privileges.ts`; history tables get INSERT and SELECT only.
- The build is ten small PRs after this one (phases 1 to 10 of the design); each phase records its
  own deferred items in `docs/future-enhancements/` and the area docs.
- INTL-14 (language in the URL) is not built while N1 holds; see `FE-20261205-language-guest-choice`.
- Once a second language is published, pages for signed-in buyers are no longer served from a
  shared cache (`private, no-store`), so those pages cost more server time; guest pages are not
  affected because guests always see English.
- Open before the first Arabic publish (not before the build): the name of the Arabic native
  reviewer, and the English text of the legal pages (terms, privacy, cookies are still "coming
  soon"), written with the lawyer.

## Alternatives considered
- **Language state as a row in the `settings` store (ADR-0042 decision 4 as written):** fits the
  state alone, but the translation store, the gate, the sign-offs and the preview would need a
  home anyway, and splitting them from the state would put one feature in two modules.
- **Keep region tags (`en-AU`) as keys:** matches the catalogue today, but the site, the profile
  and the message files already use bare codes, and a text would have to be stored once per
  country for no benefit.
- **Languages per Market in `config/markets/`:** needs a release to publish or turn off a
  language, and turning off must take effect within seconds.
- **Second approver on every row:** the owner found it too heavy for about 12,000 words per
  language (5 Dec 2026); kept only for sensitive rows.
- **TOTP for turning a language off:** slows the emergency response to an offensive translation or
  a wrong claim; publish keeps TOTP.
