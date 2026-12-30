# ADR-0068: Twelve Languages on the Site and in the Panels

**Status:** Accepted, 2026-12-25. The project owner approved the translation plan and its build on
25 December 2026. The owner's own decisions are: the languages and Simplified Chinese (1), mail to
sellers and admins in English (4), one approver for an AI draft (5, apart from the exception written there), who checks what in the panels
(6), legal pages in English (7) and the picker (8). Reviewed on 2026-12-25 by Mohammad
(software-architect) and Ali (cto): approved with changes, all applied here. Changed on 2026-12-26 by the
project owner: every AI draft may be approved together (5 and 6). Changed on 2026-12-30 by the project owner:
nothing waits for a human translator, and a Market starts with the languages the owner ordered (5).
**Amends:** ADR-0057 decisions 2, 8, 9 (new claim words in panel texts), 10 (caching for guests),
11 and 12, and what decisions 1, 5 and 7 say about one state per language; ADR-0002 as amended by ADR-0057 (guests always get English); ADR-0046 decision 3
(who may write a translation of a fixed list).
**Applies, without a change:** ADR-0019 (R2, R3, R4, R7, R8, R9, R10, R15), ADR-0052, ADR-0053. A new
data category is needed before the product itself sends texts to a model (decision 5).
**Relates to:** ADR-0008 (module contracts), ADR-0018 (step-up), ADR-0026 (versioned settings),
ADR-0034 (panel apps).

## Context
ADR-0057 built buyer languages for the site and buyer mail, with English, Persian and Arabic in the
registry. The panels are English only. The owner now wants the site, the seller panel and the admin
panel in twelve languages beside English, ten of them new. Four things in ADR-0057 stand in the way:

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
   code stays the bare `zh` (ADR-0057 decision 3) and only the page's `lang` says `zh-Hans`. `fil`
   has three letters, so every place that takes a code takes two or three. A language whose claim
   words the claim check does not cover yet has `claimWordsCovered: false`, and the site's publish
   gate refuses it. Such a language can be translated already, and a claim word that the check
   misses today leaves a row `reviewed`. So the flag may turn `true` only in a change that judges
   every stored row of that language again.
   What the flag needs (30 December 2026, in place of a native reader's check): two separate readings
   of the language with official sources, false claims and ordinary texts as tests, and the approval
   of the security review. `claim-words.md` records them and names what still passes.
2. **One list, generated for the apps.** The registry of the `languages` module is the source that
   people edit. `scripts/generate-language-registry.mjs` writes the part that the apps need (code,
   names, direction, `lang`, font, Stripe support) to `@mondapac/ui/languages`, and `pnpm
   boundaries` fails when the two differ. The apps still import no API code. One copy stays, because
   a module may not import another: `LANGUAGE_CODES` of `notifications`, which a test compares with
   the registry. No other list of languages is added anywhere; the older ones move to this list when
   their page is next changed. The list says what the platform is ready for. Which languages a
   Market offers still comes from the database.
3. **The store also holds panel texts.** Two kinds, `admin` and `seller`, join `site`, `email` and
   `page`. They use the same keys, fingerprints, checks, statuses and files. Panel texts are
   private: the public catalogue never carries them, a signed-in user reads only the texts of their
   own panel, and only the texts of the sign-in pages, from a closed list of keys, are public.
4. **A language is published per surface.** The surfaces are `site` (with buyer mail),
   `seller-panel` and `admin-panel`, each with its own state, catalogue version and history per
   Market. Events and audit rows name the surface, and a panel language that is turned off does not
   send the notice that speaks of buyers. Today's states become those of `site`. The site gate stays
   as it is, apart from decision 7. The panel gate needs: every text of that panel translated and
   checked, every sensitive text approved, and a person's tick that the pages were seen in this
   language. It has no legal check and no sign-off by a native reader, who reads samples there.
   Turning on needs `languages.language.manage` and a two-step code; turning off needs a reason and
   no code. When a panel language is turned off its users go back to English and their choice is
   kept. The panels' default is English, and mail to sellers and admins stays English.
5. **AI may write drafts, and a person makes them live.** This replaces ADR-0057 decision 12.
   - An AI draft is stored as `draft` with the author kind `ai`, the model and the run. No person is
     recorded as its author, and the server, not the caller, sets the kind.
   - It goes live only when a person approves it, for every kind of text; the database refuses it
     otherwise. AI never counts as a reviewer.
   - An unedited draft needs one person with `languages.translation.approve`, on every surface, also
     when the text is sensitive. A person who edits a draft becomes its author; if the text is
     sensitive, somebody else approves it.
   - Exception (coordinator, 25 December 2026; the owner is told and may change it): site texts under
     `consent.`, `cookies.` and `review-policy.` need two different people. The first approval of an AI
     draft makes that person its author and leaves it in Needs approval; somebody else then approves
     it. A person's own translation of these texts is sensitive, so somebody else approves it too.
   - **AI drafts may be approved together, of every kind of text** (project owner, 26 December 2026,
     in place of "site, page and email texts one by one"): the whole language, one kind, or one area.
     The doubtful texts and those about money, certificates and deleting are among them. A translator
     corrects texts afterwards. What stays: the approval is a person's act, takes only what the same person could
     approve one by one, and runs every check again. The person sees how many texts are doubtful or
     sensitive and a sample with such texts in it. The site texts that need two people need them here
     too, and the protected email texts need a two-step code. The lawyer's sign-off
     and the publish step are not changed. The audit row says how many texts there were of each sort.
   - R7: product code calls a model only through `platform/ai`, with its route, budget and off
     switch. Drafts made outside the product come in through the import as an untrusted file
     (ADR-0057 decision 13) in a mode that can only write AI drafts.
   - R8: with AI off or failing, people translate by hand and by file as today.
   - **Nothing waits for a human translator** (project owner, 30 December 2026, in place of R10's "written
     by people only" for the platform's translations). AI drafts legal, consent, badge and certificate texts
     too. Such a text, and one with a doubt about a claim, a certificate or the meaning, carries the
     flag **"Needs human review"**. The flag stops no import, no approval and no publishing. It stays
     after the approval and goes away only when a person changes the words or marks the text as
     reviewed: a specialist translator does that in a later phase. The keys are a checked-in list
     (`HUMAN_REVIEW_KEYS`). Not changed: a person approves every draft, two people approve `consent.`,
     `cookies.` and `review-policy.`, the claim check, and the English source texts, which people write.
     **The names of the fixed lists** (categories, attributes and their values, tags, certificate types) are live as soon as they
     are saved and have no Draft. Their flag is kept in `languages.fixed_text_flags` for the words it was set on, so it goes
     away when the words change. It stops nothing either.
   - **The words of the certificate types per language** (name, description, claim terms) are checked in too
     (`config/certification-seed/languages/`). The system writes them on every type that has no claim terms in the
     language, as a new published revision, and never over a person's (`addTypeLanguage`). More words only make the
     check stricter, so no second admin is asked. The bare name of a type in a script other than Latin is now a claim
     word by itself, found as a whole word; a new name in its place is a relaxation, as a removed claim term is.
   - **The native reader's sign-off is not required** (project owner, 30 December 2026). The gate shows "Not reviewed
     by a native reader", and an admin publishes only by saying so. The audit row then holds
     `nativeReviewed: false`; nothing ever says that a native reader signed. The sign-off can be given
     before or after the first publish; who signs cannot publish the language, and who published it cannot sign.
   - **A Market may start with more languages than English, by the owner's order** (project owner, 30 December
     2026: the Australian Market starts with Persian, Arabic, Simplified Chinese and Hindi). The AI texts come
     with the release (`config/language-seed`), pass the checks of a save and go live without a person's
     approval, because the owner ordered them live. The rows name that order (`approved_by_order`) and never
     a person: no account, no translator and no reader is recorded for something that nobody did. The gate is not skipped: a
     language is published only when it is green, the look at the panels' pages may come from a check that
     the release's authors made and described, and the native review is recorded as missing. The four legal
     pages stay required for an admin; the owner decided that the starting languages go live before them. What a
     person wrote, approved, turned off or removed is never touched.
   - Only the platform's own fixed texts may go to a model, never a text or data of a customer or a
     seller. For the product's own calls these texts are a new data category, `platform-text`: the
     keys of the kinds `site`, `page`, `email`, `admin` and `seller`, and the lists of decision 9.
     It is not approved yet (ADR-0019 decision 3, ADR-0052 decision 7). No capability sends it
     before the owner approves the category and an ADR records that.
   - Nothing is loaded as an AI draft before the author kind exists in the store. The Persian and
     Arabic drafts of 5 December 2026 were written by AI too, and enter a live Market only this way.
6. **A second person in the panels only for sensitive texts.** For the kinds `admin` and `seller`
   the claim-word rule of ADR-0057 decision 8 is replaced by a list of key prefixes in code: seller
   declarations, certificate decisions, money and the dialogs that delete. A claim word that the
   English does not have is a warning there, not a refusal, and such a row is approved
   in bulk only as an AI draft (decision 5); if the check cannot run, the save is still refused. `claimWordsCovered` counts for the
   `site` gate only. The site, mail and pages keep the claim-word rule.
7. **Legal pages are English only.** They are not translated in any language. A line in the reader's
   language above the text says so. The lawyer's sign-off of ADR-0057 decision 8 per translated page
   is replaced by one per Market site: the lawyer agrees to the English pages and to showing them in
   English only. The sign-off names every legal page, `seller-terms` included, and is void when the
   English of one of them changes. The published English pages stay required, and a legal
   translation that exists already is no longer served. Without the sign-off no language is
   published on the site.
8. **Guests may choose a language, behind a switch that is off.** Settings > Storefront > Appearance
   gets a "Language picker" switch, off by default, and the list of the languages it shows; the
   server accepts only languages published on the site. With the switch on, a guest's choice is kept
   in a cookie and a signed-in buyer's in the profile. Addresses still carry no language,
   `Accept-Language` is not read, and search engines and a guest who chose nothing get the Market's
   default language. **Changed on 30 December 2026** (the project coordinator's choice, with the starting languages): until an
   admin saves the appearance settings the switch is on, with Persian, Arabic, Chinese and Hindi ticked, so that guests
   see the languages a Market starts with. Settings that an admin saved stay as they are. The API still refuses a language that is not published. Any response that can
   differ by that cookie is `private, no-store`, so guest pages are no longer left out of the
   caching rule of ADR-0057 decision 10.
9. **AI may draft translations of the fixed lists.** The owner's plan has these lists among the
   texts to translate; how is decided here. Names of categories, attributes, attribute values,
   variant options and tags are written in English by people. AI may draft their other languages; a
   person approves each one in the module that owns the list before a buyer sees it. Not allowed:
   names of certificate types, and any entry that is or holds a claim word, an allergen or a diet,
   or that is printed label text (ADR-0046 decision 4). Those are translated by people.
   (30 December 2026: decision 5 now covers these entries too: AI drafts them, and they are flagged.)

Tax invoices, Stripe receipts and product text stay as they are: English (ADR-0057 decision 11,
ADR-0046). Digits stay Latin and the calendar Gregorian in every language.

## Consequences
- **Deploy.** The list of codes is closed in audit rows and in events (`languages.*`). Adding codes
  widens a version 1 field: a new reader takes every old message, but an old worker puts an event
  with a new code in the dead letters. So the API and the worker run this version before anybody
  adds one of the new languages. The checks before a rollback are in
  `docs/modules/languages/notes.md`.
- This ADR changes no page: the new languages can be added and translated, not published. The
  surfaces, author kinds, panel gate, legal rule and picker each come with their own pull request
  and review (Hassan for decisions 3, 5, 7 and 8).
- One more language later means one entry, the generator, and its claim words, font and Stripe
  support.
- The generated file is checked in, so a change of the registry touches two files.
- Bulk approval of panel texts means a person has not read every one. Sensitive texts and everything
  a buyer reads are outside it.

## Alternatives considered
- **A shared package for the registry:** needs a build step, a Dockerfile line and a workspace entry
  for a list that `@mondapac/ui` can hand to all apps, and moves the source out of the module that
  owns it.
- **Reading the registry from the API at run time:** the direction and `lang` of a page would depend
  on a request; a list that changes only with a release does not need one.
- **One state per language for all surfaces:** the seller panel would wait for the lawyer.
- **AI drafts live at once with a label:** faster, but a wrong claim or price text would reach
  buyers before anybody read it.
