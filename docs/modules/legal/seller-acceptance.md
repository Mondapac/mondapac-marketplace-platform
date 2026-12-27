# legal: seller acceptance of the Seller terms (VER-11, seller sign-up journey PR 0.5a, 25 Dec 2026)

- Table `legal.seller_acceptances`: which member accepted which version of which document, when, for
  which seller. Insert-only; one row per Market, seller, document and version, and a repeat answers
  the first row. No IP address, user agent, email or text is stored.
- Two documents, always recorded together: `seller-terms` (the published storefront page) and
  `licence-statement` (one sentence in `domain/seller-documents.ts` with its own version number; a
  spec pins the words to the version, so new words need a new number). That the details are true
  belongs to the application itself (`sellers`), not here.
- Facade `SELLER_ACCEPTANCE_FACADE`, in-process only: `currentSellerDocuments` (what to show),
  `acceptSellerDocuments` (with the versions that were shown) and `sellerAcceptanceOf` (admin:
  the acceptances a revision names, by the ids that `acceptSellerDocuments` answered; by id, because
  another tab may accept a newer version meanwhile). Call it outside a unit of work; it opens its
  own.
- Fails closed: `terms.unavailable` when no Seller terms are published or they cannot be read, and
  `terms.outdated` with the current version when another one was shown. Nothing is recorded then.
  A version whose text changed without a new number is `terms.unavailable` too, with an error log.
- Who may: `legal.seller-terms.accept` is a protected seller key, so only the Seller Owner holds it,
  and never an admin acting as the seller. The rule `own-resources` cannot tell the owner from
  staff. `legal.seller-acceptance.view` is a platform key of Onboarding and Compliance since PR 2.4b,
  whose review page shows the record; the Viewer cannot open that page and does not hold it.
- `legal` cannot import `storefront` (a module cycle through `sellers`), so storefront puts its
  published legal pages in legal's registry `LEGAL_PAGE_VERSIONS`, as catalog does for brands.
- `text_hash` of the terms is SHA-256 over the RFC 8785 canonical JSON of the version's stored
  `{ placements, layout }`, and of the statement over its UTF-8 bytes. It covers the text the admin
  wrote, not its translations, so the review step shows the source text at the tick. A page that
  shows a translation there also needs the language and the hash of the served text in the record.
- Triggers refuse UPDATE and TRUNCATE for every role. DELETE is granted for one use case,
  `legal.erase-seller-acceptances` (system only): the purge of an application that was never approved (PR 0.6b).
  **The control is the caller:** `sellers.erase-purged-acceptances`, the only one (a test pins it), checks the
  lasting mark of `sellers` first. The use case then writes `legal.purged_sellers` (insert-only); a trigger
  refuses the application's DELETE without that row, and another a new acceptance after it.
- `sellers` asks for the acceptance when the application is sent (PR 0.5b), before its own unit of
  work, and keeps both ids in the revision. The revision's author is the member who sent it; a second
  owner may send on the first one's acceptance. See `docs/modules/sellers/notes.md`.
- Published page versions are protected from a content change in code only:
  `FE-20261225-storefront-published-version-content-guard`.
- Open before the first real seller: a lawyer checks the Seller terms and the licence sentence.
- **A new version (lawyer's answer 10, 27 Dec 2026).** `sellerTermsAcceptedBy` (system) answers the published version and
  which of the given sellers accepted exactly it; null when none is published. `acceptSellerTerms` records the terms alone,
  for an approved seller, with the same owner key and the same `terms.outdated`. `sellers` asks, reminds and stops:
  `docs/modules/sellers/notes.md`, "New Seller terms". Every published version counts as new.
