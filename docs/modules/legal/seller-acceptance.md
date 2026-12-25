# legal: seller acceptance of the Seller terms (VER-11, seller sign-up journey PR 0.5a, 25 Dec 2026)

- Table `legal.seller_acceptances`: which member accepted which version of which document, when, for
  which seller. Insert-only; one row per Market, seller, document and version, and a repeat answers
  the first row. No IP address, user agent, email or text is stored.
- Two documents, always recorded together: `seller-terms` (the published storefront page) and
  `licence-statement` (one sentence in `domain/seller-documents.ts` with its own version number; a
  spec pins the words to the version, so new words need a new number). That the details are true
  belongs to the application itself (PR 0.5b), not here.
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
  staff. `legal.seller-acceptance.view` is a platform key in no default role yet; it comes with the
  first admin screen that shows the record.
- `legal` cannot import `storefront` (a module cycle through `sellers`), so storefront puts its
  published legal pages in legal's registry `LEGAL_PAGE_VERSIONS`, as catalog does for brands.
- `text_hash` of the terms is SHA-256 over the RFC 8785 canonical JSON of the version's stored
  `{ placements, layout }`, and of the statement over its UTF-8 bytes. It covers the text the admin
  wrote, not its translations: the application (PR 0.5b) shows the source text at the tick, or the
  record also needs the language and the hash of the served text.
- Triggers refuse UPDATE and TRUNCATE for every role. DELETE has no grant; the purge of abandoned
  applications (PR 0.6b) adds it.
- For PR 0.5b: store both acceptance ids and the submitting account in the revision (a second owner
  may submit on the first one's acceptance).
- Published page versions are protected from a content change in code only:
  `FE-20261225-storefront-published-version-content-guard`.
- Open before the first real seller: a lawyer checks the Seller terms and the licence sentence.
  Asking approved sellers to accept a new version: `FE-20261225-legal-seller-terms-reaccept`.
