# Content filter (platform)

Owner decision, 6 Nov 2026: free text that the public reads or hears must be clean. Alt text is read aloud by screen readers.

- **Where:** `apps/api/src/platform/content-filter/`: an injectable `ContentFilter` that reads the Market's list. The matching itself is in the shared kernel (below).
- **Config:** Market config `contentFilter.blockedTerms` (English, Persian and Arabic terms; whole words or phrases; case-insensitive; Persian/Arabic letter variants, marks and joiners are unified). No section means nothing is refused. The starter list in `config/markets/AU.json` needs a native-speaker review before fa/ar names go live.
- **Behaviour:** a field with a blocked term is refused with a validation error naming the field (code `blocked-term`; the text is never echoed or logged). Reviews keep their own check (`reviews.autoChecks`), which holds a review for a human instead.
- **Wired (package 1, catalog):** brand name, summary and logo alt text; product draft texts (a changed text keeps its last saved value and is listed in `refusedFields` as `text.blocked-term`; an import row fails with `text.blocked-term`); category names, short descriptions, keywords and search-result fields.
- **Wired (package 2):** seller About text (`about.<locale>`, `blocked-term`, in both the About save and the whole-profile save); business-activity names and description; blog posts: the submit and approval checks add the blocking finding `blocked-term` for every reader-visible text (title, excerpt, SEO fields, body, image alt text and captions, cover alt, event fields). A blog draft can still be saved with such a word; it cannot be submitted or approved.
- **Not yet:** panel messages for the new codes (frontend).
- **Existing data:** not changed. A later edit is checked; a read-only report of old values is a follow-up.

## One matcher (unified blocked words, phase 1, 6 Dec 2026)

Design: project file `design/content/blocked-words/blocked-words-design-fa.html` (v4, section 3); owner said «ساخت» for all six phases on 6 Dec 2026.

- **Where:** `packages/shared-kernel/src/blocked-terms.ts`: `foldForBlockedTerms`, `compileBlockedTerms` (a matcher with `holds` and `hits`, the positions of the terms that hit, for the later "Test a text" and categories) and `holdsBlockedTerm` (keeps a few compiled lists). The content filter and the review text checks (`reviews/domain/text-checks.ts`, signal `profanity`) both use it, so a word is found the same way everywhere. The lists themselves did not change in this phase.
- **Folding (text and terms alike):** NFKC, lower case, ي/ى→ی, ك→ک, ة→ه, default-ignorable characters (ZWNJ, ZWJ, soft hyphen, direction marks), tatweel and Arabic marks dropped, Persian and Arabic digits made ASCII, Cyrillic and Greek look-alikes made Latin, runs of white space made one space.
- **Match:** whole word or whole phrase; every term of every language is tried on every text. A word of a term with four letters or more also matches `@`→a, `0`→o, `1`→i, `$`→s, `*` for an inner letter (`f*ck`, `f**k`) and one `.`, `-` or `_` between letters (`f.u.c.k`). Shorter words match only as written. A disguised hit must still stand alone (`sh1take` is not refused).
- **Safety:** `*` only ever stands for a letter and the separators are never letters, so each character of a text has one reading and matching stays linear (a test runs long runs of disguise characters). The text and the terms never leave the matcher.
- **Changed for reviews:** review profanity now also unifies Persian and Arabic letter forms, joiners and marks, and catches look-alikes and the disguises above (more reviews may be held for a human).
- **Future (register):** image moderation, AI semantic moderation, a filter for buyer and seller messages, more disguises (`f*u*c*k`, `f u c k`, `fück`, `fuuuck`): items `FE-20261206-blocked-words-*`.
