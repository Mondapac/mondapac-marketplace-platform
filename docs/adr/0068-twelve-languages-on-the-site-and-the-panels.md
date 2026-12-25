# ADR-0068: Twelve Languages on the Site and in the Panels

**Status:** Proposed, 2026-12-25. The project owner approved the translation plan and its build on
25 December 2026 (decisions 4, 6, 7 and 8 are the owner's).
**Amends:** ADR-0057 decisions 2, 8, 11 and 12 (and what decisions 1, 5 and 7 say about one state
per language); ADR-0002 as amended by ADR-0057 (guests always get English); ADR-0046 decision 3
(who may write a translation of a fixed list).
**Applies, without a change:** ADR-0019 (R2, R3, R4, R7, R8, R9, R10, R15), ADR-0052, ADR-0053.
**Relates to:** ADR-0008 (module contracts), ADR-0018 (step-up), ADR-0026 (versioned settings),
ADR-0034 (panel apps).

## Context
ADR-0057 built buyer languages for the site and buyer mail, with English, Persian and Arabic in the
registry. The panels are English only. The owner now wants the site, the seller panel and the admin
panel in twelve more languages. Four things in ADR-0057 stand in the way:

- The registry is copied by hand into the site and, for some codes, into the admin panel. With
  thirteen languages and three apps those copies will drift.
- A language has one state per Market. A panel can be ready long before the site is, because the
  site needs a lawyer and a native reader of every text.
- A row with a claim word needs a second person. In the panels almost every page about certificates
  holds such a word, although a seller or an admin is not a buyer who relies on the claim.
- AI is not on the path. About 22,500 different texts per language cannot be typed by hand.

## Decision
1. **Twelve languages beside English.** The registry of ADR-0057 decision 2 holds `en` and `fa`,
   `ar`, `zh`, `hi`, `ru`, `it`, `fil`, `ms`, `de`, `el`, `ko`, `ja`. Chinese is Simplified: the
   code stays the bare `zh` (ADR-0057 decision 3) and only the page's `lang` says `zh-Hans`.
   `fil` has three letters, so every place that takes a code takes two or three. A language whose
   claim words the claim check does not cover yet has `claimWordsCovered: false`, and the publish
   gate refuses it.
2. **One list, generated for the apps.** The registry of the `languages` module stays the only list
   that is written by hand. `scripts/generate-language-registry.mjs` writes the part that the apps
   need (code, names, direction, `lang`, font, plural forms, Stripe support) to
   `@mondapac/ui/languages`, and `pnpm boundaries` fails when the two differ. The apps still import
   no API code. No other list of languages is added anywhere; the older ones move to this list when
   their page is next changed. The list says what the platform is ready for. Which languages a
   Market offers still comes from the database.
3. **The store also holds panel texts.** Two kinds, `admin` and `seller`, join `site`, `email` and
   `page`. They use the same keys, fingerprints, checks, statuses and files. Panel texts are
   private: the public catalogue never carries them, a signed-in user reads only the texts of their
   own panel, and only the texts of the sign-in pages, from a closed list of keys, are public.
4. **A language is published per surface.** The surfaces are `site` (with buyer mail),
   `seller-panel` and `admin-panel`, each with its own state, version and history per Market.
   Today's states become those of `site`. The site gate stays as it is, apart from decision 7. The
   panel gate needs: every text of that panel translated and checked, every sensitive text
   approved, and a person's tick that the pages were seen in this language. It has no legal check
   and no sign-off by a native reader, who reads samples there. Turning on needs
   `languages.language.manage` and a two-step code; turning off needs a reason and no code. When a
   panel language is turned off its users go back to English and their choice is kept. The panels'
   default is English, and mail to sellers and admins stays English.
5. **AI may write drafts, and a person makes them live.** This replaces ADR-0057 decision 12.
   - An AI draft is stored as `draft` with the author kind `ai`, the model and the run. No person is
     recorded as its author, and the server, not the caller, sets the kind.
   - It goes live only when a person approves it, for every kind of text; the database refuses it
     otherwise. That approval is not the second person of ADR-0057 decision 8. For a sensitive text
     the person who edits the draft becomes its author, and somebody else approves it.
   - Texts of the site and of mail are approved one by one. Panel texts that are not sensitive may
     be approved in bulk, and the audit row says how many.
   - R7: product code calls a model only through `platform/ai`, with its route, budget and off
     switch. Drafts made outside the product come in through the import as an untrusted file
     (ADR-0057 decision 13) in a mode that can only write AI drafts.
   - R8: with AI off or failing, people translate by hand and by file as today.
   - R10: names of certificate types, badge texts and `legal.*` are written by people only. The
     draft job never sends them and the AI import refuses them.
   - Only the platform's own fixed texts go to a model: no text or data of a customer or a seller.
   - Nothing is loaded as an AI draft before the author kind exists in the store.
6. **A second person in the panels only for sensitive texts.** For the kinds `admin` and `seller`
   the claim-word rule of ADR-0057 decision 8 is replaced by a list of key prefixes in code: seller
   declarations, certificate decisions, money and the dialogs that delete. The site, mail and pages
   keep the claim-word rule.
7. **Legal pages are English only.** They are not translated in any language. A line in the reader's
   language above the text says so. The lawyer's sign-off of ADR-0057 decision 8 per translated page
   is replaced by one per Market site: the lawyer agrees to the English pages and to showing them in
   English only. Without it no language is published on the site.
8. **Guests may choose a language, behind a switch that is off.** Settings > Storefront > Appearance
   gets a "Language picker" switch, off by default, and the list of the languages it shows; the
   server accepts only languages published on the site. With the switch on, a guest's choice is kept
   in a cookie and a signed-in buyer's in the profile. Addresses still carry no language,
   `Accept-Language` is not read, and search engines and a guest who chose nothing get the Market's
   default language. The API still refuses a language that is not published.
9. **AI may draft translations of the fixed lists.** Names of categories, attributes, attribute
   values and tags are written in English by people. AI may draft their other languages; a person
   approves each one in the module that owns the list before a buyer sees it. Not allowed: names of
   certificate types, and any entry that is or holds a claim word, an allergen or a diet, or that is
   printed label text (ADR-0046 decision 4). Those are translated by people.

Tax invoices, Stripe receipts and product text stay as they are: English (ADR-0057 decision 11,
ADR-0046). Digits stay Latin and the calendar Gregorian in every language.

## Consequences
- **Deploy.** The list of codes is closed in audit rows and in events (`languages.*`). Adding codes
  widens a version 1 field: a new reader takes every old message, but an old worker refuses an event
  with a new code. So the API and the worker run this version before anybody adds one of the new
  languages. Before a rollback, no new language may have been added.
- This ADR changes no page: the new languages can be added and translated, not published. The
  surfaces, author kinds, panel gate, legal rule and picker each come with their own pull request
  and review (Hassan for decisions 3, 5, 7 and 8).
- One more language later means one entry, the generator, and its claim words, font and Stripe
  support.
- The generated file is checked in, so a change of the registry touches two files.
- Bulk approval of panel texts means a person has not read every one. Sensitive texts and
  everything a buyer reads are outside it.

## Alternatives considered
- **A shared package for the registry:** needs a build step, a Dockerfile line and a workspace entry
  for a list that `@mondapac/ui` can hand to all apps, and moves the source out of the module that
  owns it.
- **Reading the registry from the API at run time:** the direction and `lang` of a page would depend
  on a request; a list that changes only with a release does not need one.
- **One state per language for all surfaces:** the seller panel would wait for the lawyer.
- **AI drafts live at once with a label:** faster, but a wrong claim or price text would reach
  buyers before anybody read it.
