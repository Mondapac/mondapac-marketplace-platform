# Content filter (platform)

Owner decision, 6 Nov 2026: free text that the public reads or hears must be clean. Alt text is read aloud by screen readers.

- **Where:** `apps/api/src/platform/content-filter/`: an injectable `ContentFilter` that reads the Market's list. The matching itself is in the shared kernel (below).
- **Config:** Market config `contentFilter.blockedTerms` (English, Persian and Arabic terms; whole words or phrases; case-insensitive; Persian/Arabic letter variants, marks and joiners are unified). No section means nothing is refused. The starter list in `config/markets/AU.json` needs a native-speaker review before fa/ar names go live.
- **Behaviour:** a field with a blocked term is refused with a validation error naming the field (code `blocked-term`; the text is never echoed or logged). Reviews keep their own check (`reviews.autoChecks`), which holds a review for a human instead.
- **Wired (package 1, catalog):** brand name, summary and logo alt text; product draft texts (a changed text keeps its last saved value and is listed in `refusedFields` as `text.blocked-term`; an import row fails with `text.blocked-term`); category names, short descriptions, keywords and search-result fields.
- **Wired (package 2):** seller About text (`about.<locale>`, `blocked-term`, in both the About save and the whole-profile save); business-activity names and description; blog posts: the submit and approval checks add the blocking finding `blocked-term` for every reader-visible text (title, excerpt, SEO fields, body, image alt text and captions, cover alt, event fields). A blog draft can still be saved with such a word; it cannot be submitted or approved.
- **Panel messages:** see phase 4 below.
- **Existing data:** not changed. A later edit is checked; a read-only report of old values is a follow-up.

## One matcher (unified blocked words, phase 1, 6 Dec 2026)

Design: project file `design/content/blocked-words/blocked-words-design-fa.html` (v4, section 3); owner said «ساخت» for all six phases on 6 Dec 2026.

- **Where:** `packages/shared-kernel/src/blocked-terms.ts`: `foldForBlockedTerms`, `compileBlockedTerms` (a matcher with `holds` and `hits`, the positions of the terms that hit, for the later "Test a text" and categories) and `holdsBlockedTerm` (keeps a few compiled lists). The content filter and the review text checks (`reviews/domain/text-checks.ts`, signal `profanity`) both use it, so a word is found the same way everywhere. The lists themselves did not change in this phase.
- **Folding (text and terms alike):** NFKC, lower case, ي/ى→ی, ك→ک, ة→ه, default-ignorable characters (ZWNJ, ZWJ, soft hyphen, direction marks), tatweel and Arabic marks dropped, Persian and Arabic digits made ASCII, Cyrillic and Greek look-alikes made Latin, runs of white space made one space.
- **Match:** whole word or whole phrase; every term of every language is tried on every text. A word of a term with four letters or more also matches `@`→a, `0`→o, `1`→i, `$`→s, `*` for an inner letter (`f*ck`, `f**k`) and one `.`, `-` or `_` between letters (`f.u.c.k`). Shorter words match only as written. A disguised hit must still stand alone (`sh1take` is not refused).
- **Safety:** `*` only ever stands for a letter and the separators are never letters, so each character of a text has one reading and matching stays linear (a test runs long runs of disguise characters). The text and the terms never leave the matcher.
- **Changed for reviews:** review profanity now also unifies Persian and Arabic letter forms, joiners and marks, and catches look-alikes and the disguises above (more reviews may be held for a human).
- **Future (register):** image moderation, AI semantic moderation, a filter for buyer and seller messages, more disguises (`f*u*c*k`, `f u c k`, `fück`, `fuuuck`): items `FE-20261206-blocked-words-*`.

## One live list (unified blocked words, phase 2, 6 Dec 2026)

- **Tables (settings):** `settings.blocked_words` (renamed from `reviews_blocked_words`; adds `category_id`, `source` `base` | `admin`, `note`), `settings.blocked_word_categories` (names per language as JSON, an action per area: `catalogue_action`, `reviews_action`, `assistant_action`, each `refuse` | `hold` | `off`; archived, never deleted) and `settings.blocked_word_lists` (the list version per Market; it only grows). Migration `20261207030000_settings_blocked_words_unified`: the admins' words so far go to the starter category Profanity of their Market.
- **Starter categories:** Profanity, Sexual, Hate and discrimination, Political, Cultural and religious, Other, with the design's actions (section 2-1); code `settings/domain/blocked-words.ts`. Hold where an area has no review queue refuses (owner decision Q5).
- **Seed:** job `settings.seed-blocked-words` (worker start, then daily) adds a Market's missing starter categories and, once, its Market file's `contentFilter.blockedTerms` as `base` words, each audited by row id. `contentFilter.termLanguages` names a term's language when it is not the Market's default; `contentFilter.termCategories` its starter category when it is not Profanity (AU: کیر and جنده Sexual per the translator file; whore and slut Sexual; the two English slurs Hate). A starter word an admin removed is never seeded again (owner decision Q1).
- **Reading:** each server holds a snapshot per Market in `platform/content-filter/live-blocked-words.ts` (`LiveBlockedWords`), published by settings' `CachedBlockedWords`: it reads the one-row list version every 15 s and the whole list only when the version moved; a change on this server is followed at once. `settings.blocked-words-changed.v1` (payload: the kind of change only) is written with every version, but an event reaches one consumer, not every server, so the version is what servers follow. A failed read keeps the last snapshot; before the first one, or while a Market is not seeded, the Market file's list counts too. No form fails because the list could not be read.
- **Who reads what:** the content filter (catalogue, sellers, blog) takes the words whose catalogue action is not `off`; reviews and seller replies (now on the live list too) take those whose reviews action is not `off`; the assistant's list is ready for phase 5. A compiled matcher is kept per snapshot version (the same array until the list changes); the shared kernel's own cache keys a new array by a hash of its words, confirmed word by word (not a JSON copy of the list).
- **Next phases:** 3, the admin super list page (Settings › Content › Blocked words; it adds the category UPDATE grants); 4, new coverage and the `blocked-term` field messages; 5, site content warning and the assistant; 6, scan existing content.

## New coverage (unified blocked words, phase 4, 7 Dec 2026)

Design section 4. Every refusal names the field, code `blocked-term`; the text and the word are never echoed, logged or evented.

- **Offer description** (`catalog/application/offer-content.ts`, `blockedDescriptionFields`): create on a platform product, create with a new seller product and edit; path `description.<locale>`. An edit checks only a text that changed, so an old description never stops an unrelated edit. A seller import row with one fails as `text.blocked-term`, like a product text.
- **Store name and business name** (`sellers` `my-file.save-general`): paths `storeName` and `businessName`.
- **Buyer name** (`identity` `change-display-name` for a customer, and the admin's `admin-rename-customer`): path `displayName`. A team member's own name is not checked (future item `FE-20261207-blocked-words-other-names`). A short name saved before its word was listed is left out of `reviewerShortNames`, so the review shows "Verified buyer".
- **Seller reply:** a blocked word now answers `body` / `blocked-term` (the other checks keep `not-allowed`); the list is the live reviews list since phase 2.
- **Review flag with its category:** a held review keeps, beside `profanity`, one signal `bwc-<category id>` per category whose words it holds (the snapshot in `LiveBlockedWords` now carries each word's category and the categories' names: `categoriesIn`, `categoryName`). The moderation list, its export and the review page answer them as `blockedWordCategories` (English names; a category no longer known is left out), never inside `signalCodes`. The admin flag reads "Blocked word · Political".
- **Panel messages:** the admin and seller forms show "This text has a word that is not allowed. Change the wording." beside the field for `blocked-term` (second PR of phase 4).
- **Lists used:** the catalogue and shop texts list (the content filter) for the Offer description and the names; the reviews list for reviews and replies.

