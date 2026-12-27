# ADR-0071: Seller Sign-up Journey: Changes Requested, Drafting Before Approval, Register Name, Tax Answer

**Status:** Accepted, 2026-12-25 (owner decision); decision 6 was accepted later the same day. The project
owner said «ساخت» (build) for the seller sign-up plan and chose on three cards the same day: product
drafts while waiting, at most 20 (decision 2), the register's name confirmed with one click (decision 3)
and an answer within two business days (decision 5). Reviewed by Ali, Mohammad and Hassan.
**Amends:** ADR-0022 decision 4 (a review in `sellers` can also end without a decision of `identity`).
**Amended by:** ADR-0073 (2026-12-25; decision 4: a difference with the register holds the approval; an admin
records a missing first period; a later change becomes a period only when the register agrees or an admin confirms)
**Changes:** `docs/modules/sellers/brief.md` section 5 (limited sign-in, tax registration, what the seller
sees of the register), AC 4 and AC 30; SEL-03 in `docs/features/01-sellers.md`;
`docs/modules/sellers/ux.md` 3.0 rule 5, 3.3 and Open 1; `docs/design/domain/sellers.md` 3.1, 3.3, 6.5, 7.7
and 7.8; `docs/design/domain/catalog.md` 8.2, `pricing.md` 5.2 and `identity.md` 5.2 beside it.
**Relates to:** ADR-0004 decision 5, ADR-0005 decision 4, ADR-0007 decision 6, ADR-0010, ADR-0013
decision 4, ADR-0018 decisions 3 and 4, ADR-0019 (R2), ADR-0024, ADR-0042, ADR-0064.

## Context
- A reviewer can only approve or reject. A wrong street number is a rejection: it changes the access
  state in `identity`, gives one free text for the whole file and spends a re-application.
- Until approval a seller can only wait, then starts from an empty shop.
- The seller types the legal name of the business, although the register just answered with it.
- The tax registration question has tables but no page. A period in `SellerTaxProfile` that has started
  can never be corrected, only followed by another one.
- Nobody tells the seller when an answer will come.

## Decision

### 1. Changes requested
1. A revision of kind `onboarding` gets one more end: `pending` → `changes-requested`. It is final; the
   next submission is a new revision.
2. **No decision use case of `identity` is called.** Its state is read live and must be `pending`, and it
   stays so. The unit takes the same file lock and version check as approve, reject and withdraw, so only
   one of them wins. A late `identity` decision that names this revision changes nothing here and raises
   the existing `decision-orphaned` alert.
3. It needs the same permission as reject and is made by a person, never in bulk, by a rule or from model
   output (ADR-0019 R2).
4. The reviewer marks **parts** from a closed list, each with a prepared reason code and, if wanted, a
   text. The text is sealed under the seller's key, shown to the Seller Owner and reviewers only, and
   never in an event, log, audit row or mail. Neither code nor text gives a register value or says that
   another seller holds the number; the form warns the reviewer of this.
5. The draft stays editable, all of it, and the slug stays held. The marks stay visible until the next
   submission, which is reviewed as a whole.
6. It is not a re-application. Each changes request adds exactly one submission to the
   file's limit for the 24-hour window in which the seller next submits. Every attempt, refused ones
   included, is still reserved and counted before any work; withdrawing and sending again earns nothing.
7. `sellers` publishes an event with ids only and sends the mail: changes are needed, never which or why.
8. **Names.** The seller status `changes-needed` now means only this: `identity` says `pending`, no
   revision is pending, and the newest onboarding revision that was not withdrawn is
   `changes-requested`. A seller rejected by `identity` is `not-approved`, with or without a
   re-application left; whether they may apply again is a separate field of the answer. Order for
   a seller who is not approved or suspended: `awaiting-review`, `not-approved`, `outside-service-area`,
   `changes-needed`, `details-incomplete`, `ready-to-submit`. The address outside the area stays a field
   of its own, so a rejected seller still sees it. If `identity` gives no re-apply limit, the field says
   yes, as today; `identity` still decides at submission.

### 2. Drafting before approval
1. **One contract in the `sellers` facade,** `draftingEligibility`, with three answers. `approved`: every
   check of today applies. `drafting`: `identity`, read live, says `pending`, the file has no approved
   revision, and an onboarding revision was once submitted, whatever its status now, so a seller who
   withdraws to correct something keeps working. `closed`: everything else (never submitted, rejected,
   suspended, unknown) and any fault. Never cached.
2. It is not the may-sell contract. `sellingEligibility` (ADR-0022 decision 6) does not change and still
   answers no. Only `drafting` stands in for the may-sell or approved-file check, and only here:
   - `catalog`: list, read, create, edit and delete one's own product draft and its pictures;
   - `pricing`: the price of such a draft, only through `pricing` (ADR-0024), after a security review.
     Offers on products of the platform's catalog stay closed;
   - `sellers`: hours (in the zone of the submitted file), store description, logo;
   - `identity`: enrolling the Seller Owner's own two-step sign-in. This one does not ask the contract:
     `identity` never asks `sellers` (ADR-0022 decision 3). It reads its own committed state and is open
     while that is `pending`, submitted or not.
3. **Everything else stays closed:** submitting a product, import, any AI use, background removal,
   attestations and certificates, stock, team, bank account and payouts, promotions, store status. Writes
   that are open to an unapproved seller today keep their own rule.
4. The use cases opened here are a second checked-in list. A test fails when one of them, except
   the `identity` enrolment, does not ask the contract, and each is tested as pending, rejected and suspended. A write already running when a
   rejection lands may finish: its result is private and purged.
5. **At most 20 products,** Market configuration; missing means none. `catalog` counts the seller's own
   products that are not deleted, in the unit that creates one, under a lock of its own per Market and
   seller. Every way of creating a product passes it. `sellers` never counts. Approval ends this limit.
6. The category picker uses the activities the seller **asked for**; submitting a product checks the
   approved ones.
7. **Nothing is public.** No draft reaches the site, search, the review queue, a feed or a count, and an
   anonymous read answers as for an unknown id. Claim words, blocked words and certification rules hold.
8. Approval publishes and submits nothing. Drafts survive approval, rejection and re-application; only the
   purge deletes them.

### 3. The register's name is shown to the seller
1. The page may show **the registered name, the kind of entity and that it is active**, nothing else, and
   never that another seller holds the number. "Not found" and "cancelled" stay one message.
2. A Market shows it only if its configuration says that the register is public and its terms allow it;
   missing means no. This is a separate switch, off until the terms are checked. The reviewers' lookup
   does not depend on it.
3. Only for the Seller Owner with a confirmed email, on their own file, by number, never in an acting-as
   session, for showing and for confirming. The answer is `no-store` and reaches no log, event, audit
   row, mail, analytics or model: a sole trader's name is personal data.
4. "Yes, this is my business" sends the file version shown, **never a name**. The server writes the
   register's name, sealed, only if number and version are unchanged and it is still the name that was
   shown; otherwise it shows the new answer and asks again. Changing or clearing the number removes a name
   that came from the register. An unconfirmed name is not stored; at most a keyed hash of it is.
5. Asking again spends the same quotas, which are not raised. An edit that leaves the number alone asks
   nothing.
6. If the register cannot answer, or the seller says no, the seller types the name and goes on; the
   reviewer sees the difference.
7. **A confirmation does not prove control of the business.** The revision records that the name came from
   the register. Such a name is never evidence: the reviewer sees "filled from the register", not
   "matches", and automatic approval is refused. No page says "verified".

### 4. The tax registration answer stays in the draft
1. The answer (no, or yes with a date not after the day of submission) belongs to the draft and to the
   submitted revision, and can be corrected freely until approval. Who registers later answers "no" and
   adds a period after approval.
2. Answer, date and zone are kept on the revision, readable without opening its sealed content.
   `settleDecision`, the one unit every path to a decision ends in, **writes one period when it approves
   an onboarding revision**: "yes" from its date, "no" from the approval. Recorded by: the revision's
   author. Recorded at: the approval. It is idempotent on the revision id. Before that there is no period.
3. New submissions must have an answer. An older revision without one, or a file that already has a
   period, writes nothing and never blocks an approval; without an answer the seller is flagged for an
   admin.
4. This is the seller's own answer. Sign-up never reads or changes `promotions.gstRulingConfirmed` or
   `tax.invoice.enabled`.

### 5. An answer within two business days
1. The number of days is a setting that an admin can change (ADR-0042), 2 at first. `sellers` reads it
   through the `settings` facade before its write unit.
2. Business days, holidays and any cut-off hour come from Market configuration, through the
   `HolidayCalendar` of ADR-0005 decision 4, in the Market's zone. The day of submission does not count
   and the due time is the end of the last day. The seller sees it in their own zone, which is named.
3. The due time is **stored on the revision at submission** and never moves. If the setting or the
   calendar cannot be read there is no due time, no time is promised, and the submission still succeeds.
4. Any end of the revision ends the clock; the next submission starts a new one. A missed due time decides
   nothing and never approves: it reminds the reviewers and tells the seller.
5. No page or mail names a time before the due time is built.

### 6. Sign-up by code (Accepted, 2026-12-25)
The project owner chose on a card: the password moves from the public page to the seller panel and is set
after the code.
1. The public page takes name and email and creates a **request, not an account**. Page, mail and
   reference look and time the same for every address. The mail holds a code and no link.
2. The reference is 32 random bytes; only its hash is stored. It works once, for 5 minutes, and travels in
   the URL fragment. The panel posts it same-origin; it is consumed atomically and swapped for a `__Host-`,
   `HttpOnly`, `SameSite=Strict` cookie. Another device starts again.
3. A code works only with the cookie of the request it was mailed for. After the right code the person sets
   a password once, on the panel. One unit creates the account or claims an unverified one; a claim
   replaces the password, removes any second factor, voids every open link, code and challenge, ends older
   sessions and opens a new one. A verified account is never changed here. Who already has a verified account is told so only
   after the right code.
4. Seller codes are separate from buyer codes and have their own hourly cap. A code lives 5 minutes and
   takes 5 tries; an address gets 3 mails an hour and is locked for 24 hours after 10 wrong tries a day.

## Consequences
- **Two releases for decisions 1 and 4.** First every API and worker node and both panels can read the new
  revision status, the "may apply again" field and the new content version. Only then may anything write
  them, and only then does `changes-needed` change its meaning.
- Readers of the seller status that change with decision 1.8: `sellerStatusOf` and the list tabs, filters
  and counts of `sellers` (the "Changes needed" tab is then read from `sellers`' own rows, "Not approved"
  is every rejected seller of `identity`); the admin list and dashboard counts; in the seller panel the
  setup hub, the review page (sending again now follows the new field) and the certificates page. The
  `changes-needed` of Offers and certificates is another thing and stays.
  Also: the my-file and draft-progress reads, `onboardingStepsOf` (its submit step follows the new field,
  not `not-approved`) and the list export. The "Changes needed" count moves from `stateCounts` to
  `sellers`' own counts and is no longer a decided seller on the dashboard; both admin readers accept both
  shapes in the first release.
- An application that is already pending stays approvable; every new duty reaches API and panel first and
  is enforced later.
- **Drafting stays off in every deployed environment until the purge** (`sellers` design 8.4) also
  removes product drafts, prices, all picture files, hours, logo and description, through each owner's own
  repeatable handler. Work on a draft counts as activity; `changes-requested` is not exempt.
- A second eligibility question lives beside may-sell. Mixing them up would let an unapproved seller sell,
  so each has its own type and its own tests on both Market fixtures.
- **Done 2026-12-27:** the purge covers all of it and runs, so drafting is open in a Market whose
  `sellers.applicationRetention.purge` is `true` (AU). `SELLER_DRAFTING_BEFORE_APPROVAL=off` closes it on a stack.

## Alternatives considered
- **A fifth state in `identity`:** sign-in would learn about a review it must not know (ADR-0022).
- **Reject with a kinder text:** still one reason for the whole file, and it spends a re-application.
- **A new seller status beside `changes-needed`:** two codes with nearly the same name, one of them for a
  rejection. Reusing the name for what it says needs a release in two steps, but no second word.
- **Open every seller-side use case and filter what is public:** one forgotten filter shows an unapproved
  shop.
- **Write the tax period when the seller answers:** a slip in a form stays in the tax history for ever.
- **Say only "matches" or "does not match":** safest, but the seller must guess what the register holds.
