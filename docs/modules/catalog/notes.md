# catalog: implementation notes

## Review of catalogue structure edits (Admin Inbox > System requests)

Field edits of existing PLATFORM catalogue structure are reviewed in area `catalogue` (on by
default, risk medium; a Market can switch it off). The edits are category details
(`PATCH catalog/admin/categories/:id`), attribute definitions (`PUT catalog/admin/attributes/:id`)
and the attribute links of a category (`PUT catalog/admin/categories/:id/attribute-links`).

- Each takes an optional `note` (1 to 500 characters, required when the area is reviewed, so a
  save without one is a `validation.failed` on `note` and nothing is kept). Each answers
  `request: {id, number}`, or null when no request was opened (area off, or the edit changed
  nothing). The links route returns it at the top level next to `links`.
- Each admin read (category, attribute, attribute links) carries `review: {reviewed, risk}`, so the
  panel asks for a note only when it is needed.
- The request holds small plain values (see `application/catalogue-review.ts`). Category details
  are flattened per locale; an edit whose values exceed the request limits is refused with
  `too-large-for-review` where the area is reviewed.
- Reverters (`application/catalogue-reverters.ts`) are registered with system-requests and write
  through the same domain path as the edit. See `docs/modules/system-requests/notes.md` for the
  outcomes and the known limits.
- A revert runs the checks an edit has, because the rules change over time. The reverters have a
  `check` that System requests calls before the unit opens: the decider holds the edit key, the
  claim-text check passes on every text the revert would write (for an attribute that includes the
  switched-off values it keeps), the content filter and locale rules hold for a category, and the
  units and publish rules hold for an active attribute. A failure, or a check that cannot answer,
  is `not-permitted` and nothing is written. A revert that would clear `material` on a published
  attribute is refused by the domain (`changed-since`), and a revert reads at most the newest 200
  revisions of an attribute.
- Imports (the attribute file import) run through a variant of the edit use case with a recorder
  that never reviews, so a file import never needs a note.

## Structure changes in Admin Inbox > System requests (owner decision of 18 Nov 2026)

- Applied now and reviewed after: category create, move and reorder, and attribute create. The
  routes take `note` (a move falls back to its reason) and answer `request`. The reverters are in
  `application/catalogue-structure-reverters.ts` and write through the in-unit functions of
  `categories/category-write-core.ts` (`discardInUnit`, `hideInUnit`, `reorderInUnit`) and the
  restructure (`restructureInUnit`).
- Wait for another admin's approval: category discard, merge, archive and products move;
  attribute discard, merge, merge of values and archive (not of a `material` attribute, which has
  its own two-person request); feature-set create. Where the area is reviewed the route checks
  the action as it would before applying it, files the proposal in the same unit and answers
  HTTP 202 with only `{request}`; nothing changes. A second proposal of the same subject is 409
  `system-requests.already-pending` with `pendingNumber`. The appliers
  (`application/catalogue-appliers.ts`) compare the subject with `before`, then run the same
  in-unit function as the route (`discardInUnit`, `restructureInUnit`, `discardAttributeInUnit`,
  `writeArchive`, `writeMerge`, `mergeValuesInUnit`, `startProductsMoveInUnit`,
  `createFeatureSetInUnit`) as the approving admin, naming the request in the audit row.
- Each approval kind is registered with every key its route's use case declares (`routeKeys`
  in `catalog.module.ts`): a products move needs `catalog.category-tree.restructure` and
  `catalog.product.approve`. What a pre-unit `check` cleared (`ClearedByRequest`) is dropped by the
  next check of the request and is handed only to the same admin in the same Market, so a
  decision that failed never reuses an earlier check.
- The tree read, the attribute list and the feature-set list carry `review`, so the panel asks for
  the note: the create, reorder and discard dialogs of a category, the restructure and move
  products dialogs (the reason is the note), and the add, discard, archive, merge and merge values
  dialogs of an attribute. A 202 shows "Sent for approval (SR-n)" and leaves the item as it is.
  Where an action only files a request its dialog says "Send for approval", says that nothing
  changes until another admin approves it, and shows no "can't be undone" line or terminal banner.
  The Attribute sets page adds a set from a dialog (22 Dec 2026): a name, an optional code, and a
  start from scratch (the Core group only) or from a copy of an active set (its groups, order and
  levels; attributes no longer active are left out and named). It sends the note where the area is
  reviewed. The list answers `locales`, so the page shows and searches each set by its name.
- Not hooked: the category-tree import and the attribute file import (see the system-requests
  notes); they run unreviewed.
- Impact counts on the request's detail page (19 Nov 2026): the category and attribute appliers
  answer `impact` (`application/catalogue-impact.ts`) with the counts of the admin impact dialogs,
  behind the same read keys (`catalog.category-tree.view`, `catalog.attribute.restructure`), in a
  read-only unit of the request's Market; the category product facts read is bounded at 2 s
  ("at least" after). Once System requests' abort signal fired, no read starts. See "Impact counts" in the system-requests notes.

## Add product is the edit form in add mode (seller #991, admin #994)

One page, no wizard. The same form serves Add and Edit; Add differs only in what is not yet
known.

- **Route.** Seller `/products/new` renders `EditForm` with the `add` prop (blank product built
  by `blankProduct(options)`); admin `/catalog/products/new` renders `ProductAdd`, which reads
  the options client-side and gives `EditForm` the `creating` prop.
- **Nothing is created until the first Save draft.** Opening the page, typing and leaving writes
  nothing. Publish (admin) and Submit for review (seller) are inactive until the product exists.
- **Save sequence (`createAndSave`).** `POST` create (seller: type, condition, SKU; admin: type
  only), then `PUT .../draft` with the page content and the `variantIds` returned by the create,
  then `router.replace` to the edit URL. Before leaving, `flushSync(() => setDirty(false))`
  releases the unsaved-changes guard so it does not prompt. A busy ref (not state) blocks a
  double submit. A 401 at either call goes to `/session-ended`. Once the create has succeeded,
  a failed or refused draft save still moves to the edit page and is told there (seller: toast;
  admin: `?saved=failed|refused`, read by `startProblemOf`), because for the seller a second Save draft would
  find the SKU taken (the admin create has no SKU). A failed create stays on the page with its problem shown.
- **Reads before the first save** come from the options endpoints, not a product read:
  `GET catalog/seller/products/options` and `GET catalog/admin/platform-products/options` (use cases
  `OwnProductOptions`, `PlatformProductOptions`): product types, locales, tax categories,
  categories (seller also conditions and `sellerCanCreateProduct`; the seller's product types are
  filtered to the types that seller may sell). A failed category read
  degrades to an empty list; the other answers stay usable.
- **Loading and guards.** The seller page loads the options server-side; when
  `sellerCanCreateProduct` is false it shows `catalog.create.closed` instead of the form. The
  admin page loads them client-side with loading, failed and retry states, and shows a no-access
  message (with a back link) when the session lacks the edit permission.
- **Seller and admin differ in one card.** The seller gets a "Your offer" card (type,
  condition, SKU; all required, checked before the call). The admin picks the product type in
  the Organisation card; a missing type is reported at the top and focuses the field.
- **DOM order equals visual order.** The two-column layout is an explicit `lg:` grid with
  `col-start`/`row-start`/`row-span`; no `order-*` classes, so tab and screen-reader order match
  what is seen. Add a card by giving it an explicit cell, not by reordering.

## Brand archive reason

`POST catalog/admin/brands/:id/archive` takes an optional `reason` next to `version` (trimmed, at
most 500 characters, no control characters or line breaks; empty or null means none; anything else
is `validation.failed` on `reason`). It is used when an admin turns a seller's proposal down or
retires a live brand. The text is stored on the brand (`catalog.brands.archive_reason`, CHECK:
only on an archived row) for the proposing seller's notice; the audit row `catalog.brand.archived`
records only `reasonGiven` (audit rows and events carry no text, ADR-0009 decision 6). No decision
reads it; a merge never sets it and a Restore clears it. The seller of a proposal reads it in the
decision mail and beside the proposal in the seller panel; the admin brand answers do not carry it.

Any panel that shows the archive reason (the seller's notice, an admin view) must render it as plain
text, never as HTML: no `dangerouslySetInnerHTML`, no Markdown, no auto-linking.

## Brands upgrade: overview (Dec 2026)

Design: brands upgrade v3 (project file `design/admin/brands-upgrade/brands-upgrade-fa.html`), after
Brands v2. 13 PRs; the last code reached main on 24 Dec 2026 (`b1b91763`). The API rules are in
`docs/design/domain/catalog.md` («Admin Brands upgrade, PR …»); the sections below hold what the code
does not say by itself.

| Subject | PRs | Where |
| --- | --- | --- |
| Brand page with tabs, list logos and quick chips | 1.1 (#2175) | «admin brand page and list» below |
| Merge records, impact, 30-day Undo, held seller notice | 2.1 (#2184), 2.5 (#2201) | domain doc; «merge preview, Undo…» below |
| Sliders, showcases and mega menus follow a merge | 2.2 (#2190) | domain doc; `docs/modules/storefront/storefront.md`, «Brand references follow a merge» |
| Archive with products, Restore, orphan release | 2.3 (#2204), 2.5 (#2201) | domain doc; two sections below |
| Address of a merged brand on the site | 2.4 (#2191) | «the address of a merged brand» below |
| Description per language, search texts, focus point, one save | 3.1 (#2196), 3.2 (#2203), 3.3 (#2200) | domain doc; three sections below |
| Similar brands of a proposal | 4.1 (#2207), 4.2 (#2211) | domain doc; two sections below |
| Products by brand, or without one | 4.1 (#2207), 4.3 (#2213) | domain doc; «products without a brand in the admin» below |
| Merge of an archived brand, counts of spellings and proposals | #2225 | domain doc; «what the design left» below |

Owner decisions (23 Dec 2026): the admin chooses what happens to the products of an archived brand;
the brand name stays one text and only the short description is per language; the languages come from
Settings › Languages, never from a list in the code.

Background jobs: `catalog.send-brand-merge-notices` (every minute), `catalog.purge-brand-merge-moves`
(every 6 hours) and `catalog.release-archived-brand-products` (hourly).

First deploy: five migrations, in this order: `20261224081000_catalog_brand_merges`,
`20261225020210_storefront_brand_references`, `20261225020220_catalog_brand_archived_aliases`,
`20261225020230_catalog_brand_texts`, `20261225041500_catalog_brand_merge_archived_source`. Count
the orphaned products first (query in the next section): the first run of the release job clears them.

What the design left out of these PRs came after them (#2225, «what the design left» below).

Found while writing this:

- The site's sitemap lists no brand pages, with or without «Hide from search engines»
  (`FE-20261224-brands-sitemap`).

The other deferred items are named in the sections below and, for content, in `storefront.md`; the
full list is `docs/future-enhancements` (`*-brands-*`, `*-storefront-brand-references-*`,
`FE-20261223-storefront-restore-version-merged-brand`, `FE-20261223-blog-linked-brand-merge`).

## Brands upgrade: archive with products and Restore (PR 2.3, Dec 2026)

The rules are in `docs/design/domain/catalog.md` («Admin Brands upgrade, PR 2.3»). Products that
point at an archived brand (orphans: no brand on the site, and not under Unlinked names) are
released by the hourly job `catalog.release-archived-brand-products`; its first run after the deploy
releases the old ones and logs `released` per Market. To count them beforehand:

```sql
SELECT p.market_id, count(*) AS orphans, count(DISTINCT p.brand_id) AS brands
  FROM catalog.products p JOIN catalog.brands b ON b.id = p.brand_id
 WHERE b.status = 'archived' AND b.merged_into_id IS NULL
 GROUP BY p.market_id;
```

An archived brand whose name or spelling another brand took can be merged into that brand
(«what the design left», below).

## Brands upgrade: texts per language and one page save (PR 3.1, Dec 2026)

The rules are in `docs/design/domain/catalog.md` («Admin Brands upgrade, PR 3.1»). For the code:

- `application/brands/brand-texts.ts` makes the source fingerprint. Changing what goes into it marks
  every stored translation as «needs update», so do not change it without a data step.
- `summary_locale` has no UPDATE grant: the source language of a brand is fixed at insert.
- `brand-alias-change.ts`, `brand-name-check.ts` and `brand-changes.ts` hold the rules that
  `brand.edit`, `brand.aliases-set` and `brand.page-save` share.
- The languages come from the platform tokens `CONTENT_LANGUAGES` (names, direction, state; for the
  page) and the catalogue's Market policy (`locales`; what may be written now).
- A saved Brands filter now also keeps the switches Without logo, No products and From sellers;
  before this PR they were dropped when a filter was saved.

Not built, with their items: search texts per language (`FE-20261223-brands-seo-per-language`) and
a brand name per language (`FE-20261219-brands-translated-names`).

## Brands upgrade: admin texts, search texts and focus point (PR 3.2, Dec 2026)

Admin only, on the API of PR 3.1. In `apps/admin/src/brands`:

- The brand page saves with one request, `PUT …/{id}/page`, with only the parts that changed
  (`pageBodyOf` in `brand-form.ts`). A new brand is created with its content first and then saved
  the same way; a refused second step keeps the page open and never creates the brand twice.
- Translations tab (`brand-page-translations.tsx`, editor `brand-text-editor.tsx`): one row per
  language of Settings › Languages, no language is written in the code. When they cannot be read
  the stored texts show by code, read only, and the source text can still be changed.
- `brand-texts.ts` keeps for each typed text the source text it was made from, and turns that into
  the server's fingerprint at save. A text made from a source text of the same save goes without
  one. «Still correct» is not offered while the source text has unsaved changes, because the API
  can only name the saved one.
- A language turned off while the page is open is refused as `not-writable`: the page reads the
  languages again, puts that text back as stored and says so.
- Search (SEO) tab: title, description, «Hide from search engines», in English letters; an empty
  field means the automatic text. The header's focus point uses the slider's `FocusField`; the
  frames (6:1 computer, 15:7 phone) follow the header's height on the site (`.br-cover` in
  `apps/web`), so change `FRAMES` in `brand-header-focus.tsx` with it.
- The list has the column Translations and the filter «Missing text in». A text that needs an
  update is not missing, so the column and the filter can differ.

## Brands upgrade: merge preview, Undo, Archive and Restore in the admin panel (PR 2.5, Dec 2026)

- One merge dialog, `apps/admin/src/brands/brand-merge-dialog.tsx`, serves the row menu, the ticked
  rows, the brand page, the Archive dialog and the Duplicates page. It reads
  `merge-impact` for the brand to keep and draws «What happens» (`brand-merge-impact.tsx`); Merge
  stays off until that answer is there. Site content that could not be read (`content: null`) is
  told as unknown, never as zero, and the counts come from the totals, because the name lists are
  empty for a caller without the storefront keys. A brand the server would refuse is named and left
  out. Every merge goes through the bulk route, also for one brand; its answer has `mergeIds` and
  (new here) `productsMoved`.
- The toast after a merge has one Undo for all its merges (`brand-undo.ts`, the last merge first).
  For 30 days the brand page has the same Undo in its header (the merged brand), the Status card and
  the History cards of both brands. All read `GET …/merges` once (`use-brand-merges.ts`). The history
  has no merge ids, so `mergesByEntry` pairs a merge with the entry of its kind written nearest to it.
- Archive (`brand-archive-dialog.tsx`) reads `archive-impact`. With products it asks once for all the
  brands: move them (opens the merge dialog) or leave them without a brand (`products: "unlink"`).
  With none it sends no choice, so a brand that got products meanwhile is skipped and named.
- Restore… is on the page and the row menu of an archived brand that was not merged. When another
  brand has the name or a spelling, the refusal names that brand, links to it and, when it is live,
  offers «Merge into …», which opens the merge dialog with that brand picked.

## Brands upgrade: similar brands in the review of a proposal (PR 4.2, Dec 2026)

Admin only, on the API of PR 4.1. In `apps/admin/src/brands`:

- A proposal's Details tab starts with the card Similar brands (`brand-page-similar.tsx`,
  `GET …/{id}/similar`): the logo, the published products and why each brand is similar. «Use this
  brand…» opens the one merge dialog with that brand picked (`initialTargetId`); it waits while the
  page has unsaved changes. A reader sees the brands without the button.
- The merge preview (`merge-impact`) counts the products without a brand that a proposal's merge
  links (`productsLinked`); «What happens» says how many.
- Turn down, single and bulk, has three ready reasons (`turn-down-reason.tsx`). The reason goes to
  the seller word for word, in the decision mail (`application/seller-mails.ts`) and beside the
  proposal in the seller panel, so the ready texts are written to the seller.
- The list has the column Similar on the Proposed view only. `columnTabs` of the shared paged list
  (`packages/ui`) ties a column to views; the column picker offers it only there and keeps the
  admin's choice on the others.
- The export of that view asks for `columns=similar` while the column is on show (`exportColumns` of
  the paged list). Past 200 proposals the API makes no file; the toast says so, with the number, and
  how to go on.

## Brands upgrade: similar brands and products without a brand (PR 4.1, Dec 2026)

The rules are in `docs/design/domain/catalog.md` («Admin Brands upgrade, PR 4.1»). For the code:

- `domain/brand-similarity.ts` is pure: `BrandSimilarityIndex` folds the active brands once and
  answers a whole page of names. `application/brands/brand-similar.ts` does the one read; the list,
  the export and `brand.similar` all go through it.
- `brandNameKey` still decides Duplicates and Unlinked names. The similarity folds more (accents,
  Arabic vowel marks, Arabic and Persian yeh and kaf), so a `same-name` pair may have two keys; do not use one for the other.
- Near-duplicates among active brands (the Duplicates page) stay with
  `FE-20261219-brands-fuzzy-duplicates`.

## Brands upgrade: the brand page of the buyer site (PR 3.3, Dec 2026)

The rules are in `docs/design/domain/catalog.md` («Admin Brands upgrade, PR 3.3»). For the code:

- `PublicBrandQuery` filters the translations with the platform token `MARKET_LOCALES` (`published`),
  not with the catalogue's Market policy: `locales` there includes Draft languages.
- The site picks the language in `brandOf` (`apps/web/src/storefront/brands.ts`). Do not add the
  language to the path: the proxy asks the same path for the redirect and the two share the answer.
- The focus point is `object-position` on `.br-cover img`; it is physical, so it does not flip in a
  right-to-left page.

## Brands upgrade: admin brand page and list (PR 1.1, Dec 2026)

Design: brands upgrade v3 (project file `design/admin/brands-upgrade/brands-upgrade-fa.html`);
this PR is admin only, no API change.

- The brand page (`apps/admin/src/brands/brand-page.tsx`) is a one-row header (small logo, name,
  status; View on site, the status's main button, More: Archive…, Copy link; on a phone View on
  site or Approve… and ⋯) over six tabs, one file each: `brand-page-details.tsx`,
  `brand-page-logo.tsx`, `brand-page-translations.tsx` (the short description is the source text,
  English for today's brands), `brand-page-seo.tsx` (both got their full content in PR 3.2),
  `brand-page-spellings.tsx`, and History (`brand-history.tsx`). The side column is
  `brand-page-summary.tsx` (preview, products, status, «Ready for the site»). Tab ids, the
  field-to-tab map, dirty and error marks and the ready list are in `brand-page-tabs.ts`; later
  PRs add their tab's content in that tab's file.
- The tab is in the address (`?tab=translations`; Details has none), pushed to history so Back
  works. Every tab stays mounted (hidden when not on show), so moving between tabs loses nothing;
  one Save bar saves all of them and Discard takes all back. A save with mistakes opens the first
  tab that has one (a red count on the tab) and focuses the field.
- Merge into… (row menu, bulk, the brand page) and the Duplicates page pick the brand to keep
  with the panel's shared brand picker (`content/showcases/showcase-brand-field.tsx`, live brands
  by name or another spelling, read from `catalog/admin/brands` with `catalog.brand.read`; the
  product form's `catalog/admin/brand-picker` needs `catalog.platform-product.edit`, so it is not
  used here).
- The list shows each brand's logo (`l128`, a new admin relay size) or its initials with a grey
  «No logo», and one-press chips Without logo, No products and From sellers
  (`PagedListConfig.quickFilters` of the shared super list).
- Future items of the design's section 13 (both here and in `docs/future-enhancements`):
  `FE-20261223-brands-bulk-set-brand` (Set brand… on published products, after a product brand
  lock), `FE-20261223-brands-seo-per-language` (per-language SEO and hreflang),
  `FE-20261223-brands-merged-slug-search-filter` (`?brands=old-slug` in site search),
  `FE-20261223-brands-phone-bulk-in-menu` (the list's Bulk action inside ⋯ on a phone), and the
  existing `FE-20261219-brands-translated-names`, `-fuzzy-duplicates`, `-history-text-values`,
  `-featured`, `-seller-owner-edit`, `-svg-logos`, `-xlsx-import-export`, `-picture-takedown` and
  `-proposal-logo`. Closed here: `FE-20261219-bulk-dialog-height-and-all-tab-gap`.

## Brands upgrade: the address of a merged brand (PR 2.4, Dec 2026)

- `GET /catalog/brands/{slug}` for a brand that was public and then merged answers
  `{ redirectTo, permanent }` (200, no migration, no new route) instead of `brand.not-found`: the
  slug of the active brand at the end of at most 5 merges. A chain that is longer or ends at an
  archived brand is `brand.not-found`, as is a proposal merged before it was approved (its address
  was never public, so a visitor does not learn it existed).
- `permanent` is false while any merge of the chain can still be undone (30 days, PR 2.1), because
  browsers keep a 308 and Undo could not take it back. A Market reads its own merge run; without
  one it reads the shared record, and only an untouched one (version 1) counts as settled. When
  another Market's run makes it unclear, the answer stays temporary. A merge from before PR 2.1 has
  no Undo, so it is permanent.
- The buyer site answers the redirect in the proxy (`apps/web/src/storefront/brand-redirect.ts`):
  `/brands/loading.tsx` sends a 200 before the page knows, so the page cannot. 307 with
  `Cache-Control: no-store`, or 308; the query is kept (`?all=1&page=2`). The page asks the same
  read and shares the answer for 8 seconds (`page-read-cache.ts`), so a brand page still costs one
  brand read and an Undo shows on the site within those seconds. The page redirects by itself
  only when the proxy's read timed out.
- Deferred: `FE-20261223-brands-merged-slug-search-filter` (`?brands=old-slug` in site search) and
  `FE-20261223-brands-not-found-status` (an unknown brand's page is a 404 page sent with status
  200, for the same `loading.tsx` reason; as before this PR).

## Brands upgrade: products without a brand in the admin (PR 4.3, Dec 2026)

- The Products filter panel has a Brand field: the shared brand picker (live brands by name, with
  their logo and published products) and, always under the results, the fixed choices «No brand
  typed» (`brandState=none`) and «Typed, not linked» (`brandState=unlinked`). One brand condition
  holds at a time, as the API asks. A session without `catalog.brand.read` gets the fixed choices
  only.
- Unlinked names has View products in the row menu: `/catalog/products?brandTextKey=<nameKey>&
  brandName=<name>`, opened on the All tab. Its total can be higher than the row's Products count,
  which counts published products only. A saved filter keeps the key, not the name, so its chip
  shows the key (`FE-20261224-products-saved-unlinked-name-label`); a saved brand's name is looked up.
- The bulk selector and the export now carry every filter of the list (`definedFilters`). Before,
  they left out `brandId`: «Select all N products in this filter» on a brand's products acted on
  the whole tab.
- Kit: `SearchSelect` has `fixed` choices (never filtered, never picked by Enter unless the arrows
  went there), `ListFilterField` a `control` of its own, and a `Popover` hosts the lists of the
  search selects in it, so a press in one no longer closes the panel.

## Brands upgrade: what the design left (Dec 2026)

The rules are in `docs/design/domain/catalog.md` («Admin Brands upgrade, what the design left»).

- `archivedSourceSpellings` (`application/brands/brand-spellings.ts`) is the one place that decides
  whether an archived brand may be merged into a target; the merge and its preview both use it.
- The archived source keeps its rows in `brand_archived_aliases`: the target gets new alias rows, and
  Undo removes only those. So after an Undo the brand can be restored as before.
- The Spellings tab shows the products per saved spelling of a live brand, names the similar names
  still under Unlinked names with a link, and for an archived brand lists `archivedAliases`.
- The Status card of a proposal says how many products use its name (`unbrandedProductCount`).
- Shots: `apps/admin/test/brands-shots/gaps-shots.mjs`.

## Saved filters of the phase 2 lists

Eleven admin lists and two seller lists register with `lists` (super list B0-1b), so they have
saved filters through the generic routes: `admin.catalog.variants`, `variant-requests`,
`attributes`, `products-missing-details`, `attribute-suggestions`, `brands`, `business-activities`,
`tags`, `tag-suggestions`, `category-proposals`, `review-queue` (the Product review queue and the
Revision queue are one list, told apart by the `kind` filter), and `seller.catalog.attribute-suggestions`
and `seller.catalog.topic-suggestions` (one set per store). The saved document is
`{ v: 1, q?, filters, sort, direction }` with no tabs; each list's own reading of its filter keys
checks the values. Each list is guarded by the key its list use case checks; admin filters are
shared with `catalog.saved-filter.share`, seller filters with `catalog.own-saved-filter.share`. The
lists have no column choice yet (no `columns`). A saved attribute `missing` locale is checked for
shape only; the Market's supported locales are not known when a filter is saved.

## Bulk decide of the review queue (list 13)

`POST /catalog/admin/review-queue/bulk-decide` (use case `catalog.review-queue-bulk-decide`, key
`catalog.product.approve`, admin only). Body: `kind` (`revision` or `offer`), `action` (`approve` or
`request-changes`), `reasonCode` (only with `request-changes`; the product or the offer change
reasons), `items` (1 to 50). Revision items are `{ id: productId, revisionId, version }`, offer
items `{ id: offerId, version }`; results are keyed by `id`. Each row runs the single use case as
the caller. A bulk approve passes no ticked check, so a revision whose review needs checks comes
back `skipped` with `review.checks-missing` (owner decision 20 Nov 2026). Offers and revisions are
separate calls because their reason codes differ.

## Search of the review queue (list 13)

`GET /catalog/admin/review-queue` and its `/export` take `q`: text, 2 to 100 characters once
trimmed (`''` is no search; shorter, longer, a non-string or a control character is
`validation.failed` on `q`). It keeps the rows of both kinds whose product code, product name or
seller public store name contains the text, in any case; `%`, `_` and `\` are matched as typed. The
name is the one the row shows, in the Market's default locale: the pending revision's for a product
revision, the published one for an Offer (an Offer on an unpublished product has no name to match).
Store names are owned by `sellers`: catalog asks `sellers.searchStoreNames` (through the
`StoreNameSearch` port) before the read unit, and the matched seller ids join the condition. That
method answers at most 200 sellers and accepts at most 80 characters, so a longer text matches
products only; a failed store search fails the read (`access.unavailable`, 503) rather than show
the queue without the store matches. When more than 200 stores match, the list answers
`searchCapped: true` (the rows of the stores left out are missing; narrow the search) and the export
is refused as `validation.failed` on `q` with `too-broad`, never a partial file. `q` composes with
every other filter and with `total`; `totals` stay the whole queue per kind. Saved filters keep `q`
under the same rule. No index was added. The expected plan (not measured) is that the partial queue
indexes pick the queue rows and the search filters them; Prisma's relation filters are uncorrelated
subqueries, which Postgres may hash over the whole tables. Before the catalogue reaches about 100k
products, or on the first slow-query report, capture `EXPLAIN (ANALYZE, BUFFERS)` on seeded data and,
if needed, move the search to a `$queryRaw` with a correlated `EXISTS` (database review of PR #1267).

## Claim term impact count (C-7)

`POST /catalog/admin/claim-terms/impact-count` (use case `catalog.claim-terms-impact-count`, key
`certification.type.edit` imported from `certification`, admin only, refused in acting-as). Body:
`{ typeCode?, termsByLocale: { <locale>: string[] } }`; answer `{ products, offers, total, complete }`.
Read-only. It scans published product texts (name, short description, description) and published Offer
descriptions, 100 texts a call to `certification.matchCandidateClaimTerms` (request X-1), stopping at
20,000 texts or 10 seconds (`complete: false`, "at least N"). Errors: `validation.failed` 400 (the
terms the matcher cannot use are refused with `details.fields`), `access.denied` 403,
`request.throttled` 429 (shares the claim-text check budget, 30 a minute), `access.unavailable` and
`claim-text.check-unavailable` 503 ("We couldn't count"; never a zero). Not yet counted: category
names and descriptions (seller and platform), attribute definition names and option labels,
category-proposal texts; they join with the rescan job (design 6.4, slice 18).

## Seller category scope by business activity (owner decision of 31 Oct 2026)

A seller may pick and save only categories inside the business activities assigned to them.
One helper decides it: `SellerCategoryScope.allowedCategoryIdsForSeller(context, sellerId)`
(`application/business-activities/allowed-category-ids.ts`, a Nest service of `CatalogModule`).
It answers the ids of every category at or below the categories linked to the seller's ACTIVE
activities (links are level 1-2; children inherit; the structure is `liveCategoryTree`'s, a hidden
node counting as a link of the chain). No activity, inactive ones only or no link: the empty set.
The assignment comes from `sellers.sellerBusinessActivities` through the port
`SellerActivityReader` (adapter `SellersSellerActivityReader`); any refusal or fault, and a tree that
cannot be built, is `access.unavailable` (fail closed, never "every category"). It opens its own
read-only unit, so callers ask it before theirs.

Where it applies (SELLER scope only; platform and admin paths are unchanged):

- seller picker `GET /catalog/seller/products/category-picker`: only choices inside the scope; an
  empty scope answers `choices: []` with `notice: "no-activity"` (the form says "Ask the team to set
  your business activity before choosing categories."); an unreadable scope is 503.
- seller submit (`SubmitProduct` passes the set to `FreezeRevision.freeze` options): a category
  outside is the issue `category.not-in-activity` at `categoryIds.<n>` of `revision.not-ready`
  (unless that place already has another issue); an unreadable scope is `access.unavailable`.
  Saved drafts and published revisions are never changed or deleted; the rule bites at the next
  submit, so seller-import drafts meet it when they are submitted.
- category proposal: a parent outside is `validation.failed` with `platformParentId`
  `category.not-in-activity`.
- Offer on a PLATFORM product (`own-offer.create-on-platform-product`, ADR-0040 obligation 1;
  business activities v2 phase 1 PR 1, 19 Dec 2026): the product must have at least one category of
  its published revision inside the scope, else `category.not-in-activity` (HTTP 422). Checked after
  the type rule and before the claim-text control, and again in the write unit with the same set.
  The import row use case (`own-import.row-offer-create`) calls the same use case, so a run never
  creates an Offer outside the scope (the row fails with that code). Existing Offers are not touched.
- seller import check of a `sell-from-catalogue` file: a row on a product outside the scope is the
  row issue `category.not-in-activity` at `productCode` (facts carry the published categories);
  an unreadable scope refuses the check with `access.unavailable`.
- seller import check of a `my-products` file (FE-168, business activities v2 phase 4): a row whose
  category resolves to one outside the scope is the row issue `category.not-in-activity` at
  `category`, so a draft is never saved outside the scope; the submit-time check stays as well.
- admin "Move products" (FE-168): each SELLER product is moved only when the target is inside its
  seller's scope (read once per seller in a batch, before the product unit; a failed read is not kept). Outside, the product is
  recorded `skipped` (it stays on the source, the seller gets no email, log
  `catalog.run-category-product-moves.outside-activity-scope`); an unreadable scope fails that
  product only. PLATFORM products have no scope.

Deferred (docs/future-enhancements, FE-169, FE-170; FE-167 and FE-168 were built in v2 phase 4,
below): an impact count before an activity or link is
removed; the proposal form's parent list. Business activities v2 future items: FE-20261219-*
(storefront pages by activity, AI activity suggestion at sign-up, per-activity commission and
delivery rules, activity icons).

## Per-seller category exceptions (business activities v2, phase 4, 19 Dec 2026; FE-167)

- `catalog.category_exceptions` (grants SELECT, INSERT, DELETE; never updated): an admin
  opens a live level 1 or 2 category for one seller outside the seller's business activities, with
  a reason (1 to 300 characters, one line) and an optional end (`ends_at`, exclusive; at most 730
  days ahead). Unique per Market, seller and category; at most 20 per seller (ended ones count
  until removed; an add replaces an ended one of the same category). The seller id is a plain id.
- `SellerCategoryScope.allowedCategoryIdsForSeller` adds the categories of the seller's exceptions
  that have not ended to the activity links before `categoryIdsAtOrBelow`, so every caller (picker,
  submit, propose, platform-product search, Offer create on a platform product, import check) sees
  the same scope. A seller with no activity but an exception gets that branch only. A read fault is
  `access.unavailable` (fail closed).
- Routes `catalog/admin/sellers/:sellerId/category-exceptions`: GET (`catalog.business-activity.read`;
  every exception, ended ones `live: false`, with the category's name, its department and the admin),
  POST (add 1 to 10) and DELETE `/:exceptionId` (`.edit`, and a fresh two-step code for the admin
  step-up action `catalog.seller-category-exception.change`). Refusals: `seller.not-found` (no
  approved store), `validation.failed` (`unknown`, `too-deep`, `already-open` on `categoryIds.N`),
  `category-exception.limit` (409, `details.max`), `category-exception.exists` (409, another admin
  added it meanwhile; nothing written), `category-exception.not-found`.
- Removing an exception narrows the scope at once; existing products and Offers are not touched
  (ADR-0040 obligation 1). Audit `catalog.seller-category-exception.added` / `.removed` (ids and the
  end; the reason stays in the row).
- Admin panel: card "Extra categories" on the seller page (Selling tab, saves at once): the list
  with reason, end and who added it, "Add categories" (dialog: level 1-2 picker from
  `.../business-activities/category-tree`, reason, optional end date = the end of that day in the
  admin's browser zone) and Remove with a confirm; both writes ask the two-step code. Screenshots
  harness `apps/admin/test/extra-categories-shots`.
- Deferred (docs/future-enhancements): sellers-with-exceptions count on the activity page
  (`FE-20261219-business-activities-exception-count-on-activity`), the seller's own view and mails
  (`...-exception-seller-view`), editing an end date or reason and a history of removed reasons
  (`...-exception-edit-end`).

## Business activity history and reach (business activities v2, phase 2, 19 Dec 2026)

- `catalog.business_activity_revisions` (insert-only, grants SELECT and INSERT): every write of an
  activity appends the whole definition after the change (code, status, description, names as an
  object of locale to name, linked category ids) with the action (`created`, `edited`, `activated`,
  `deactivated`, `deleted`), the admin and the reason (a deactivation). The repository writes it in
  the same unit as the activity (`add`, `save`, `remove` take the revision), so no write is missed.
  No foreign key to the activity: a deleted activity's history stays. The migration wrote a
  `baseline` revision 1 (no author) for every existing activity.
- `GET catalog/admin/business-activities/:id/revisions`: newest first, keyset by revision number,
  each with its changes against the revision before (settings, branches added and removed, names
  per locale); authors are named through identity's change-actors rule.
- `GET .../reach?categoryIds=...&activityId=...`: departments, categories, product categories,
  published and platform products a seller of the activity would reach, computed with
  `categoryIdsAtOrBelow` (the seller's own scope). With `activityId`, `removed` counts the live
  categories lost, the published products leaving the reach (no category left inside) and the
  sellers carrying the activity. The product count is of all published products, not only those
  sellers' (FE-20261219-business-activities-seller-products-out-of-reach).
- `GET .../category-tree`: live level 1 and 2 branches with the live categories below and the
  published products each reaches, for the activity page's tree.

## Business activity review checklist (business activities v2, phase 5, 19 Dec 2026)

- `catalog.business_activities.review_checklist` (JSONB, `[]` by default): at most 10 items
  `{ id, text }` in display order, text 1 to 120 characters, unique in the list (any case). It is
  what a reviewer ticks when approving a seller, or a seller's first product, in the activity
  (ADR-0040 decision 4). Panel text in the Market's default locale: the claim-term matcher and the
  content filter refuse it like a name (`business-activity.claim-word`, `blocked-term`); a checklist
  item is never a certification.
- Create and edit take `reviewChecklist`; left out or null on an edit keeps the stored list, `[]`
  clears it. Text length is counted in UTF-16 units, as for names. An item keeps
  its id while the request names it, so ticks recorded against an id stay meaningful; any other
  item gets a new id. Revisions keep the checklist (null on revisions written before phase 5, read
  as none); the history shows items `added`, `removed` and `changed` (field `checklist-item`).
- Seller approval (phase 5 PR 2): `POST sellers/admin/:sellerId/review/approve` takes
  `checklistItemIds`; every item of every activity the seller carries must be named
  (`review.checklist-incomplete`, `details.missing`), and an id outside those checklists is
  `review.checklist-changed` (stale page). The checklists come from catalog's in-process
  `businessActivityReviewChecklists` (rule anonymous, never over HTTP) before unit 1; unit 1
  checks the seller's activities did not change meanwhile. Ticks are `sellers.review_checks`
  rows with code `checklist-<itemId>` (who and when; the text at the time is in the activity's
  revisions). `GET sellers/admin/:sellerId/review/checklist?revisionId=` shows the page.
  From seller sign-up PR 0.2 the checklist of a seller that carries no activities is that of the ones
  it asked for (`source: requested`), and the approval may assign them (`requestedActivities`).
  Catalog unavailable refuses the approval (fail closed). An activity without items needs no
  tick, so existing activities (all `[]`) change nothing.
  Known limits (PR 1979 review): the checklists are read before unit 1, and unit 1 re-checks only
  the seller's activity set, so an item added to an activity in that moment is not required for
  that approval. Ticks are written in unit 1, before identity decides; when identity refuses they
  stay as the record of what the reviewer stated, and the next approval rewrites them. An inactive
  activity still carried by the seller keeps its items; an activity catalog does not know (deleted)
  needs no tick. Ticks need a signed-in reviewer (otherwise `access.unavailable`). No activity has
  items until an admin adds them, and the admin panel that ticks them ships in this phase.
- First Offer approval (phase 5 PR 3): `POST catalog/admin/offers/:offerId/approve` takes
  `checklistItemIds`. When the seller has no other Offer ever published (not deleted), every item of
  every activity the seller carries must be named (`offer.checklist-incomplete`, 409,
  `details.missing`); an id off those checklists is `offer.checklist-changed` (409). The activities
  come from `sellers.sellerBusinessActivitiesForReview` (rule anonymous, in-process only, called
  after `catalog.product.approve` is checked) and their checklists from catalog, read after the
  eligibility checks outside any unit; unreadable is `access.unavailable` (fail closed). Ticks are
  `catalog.offer_review_checklist_ticks` rows (insert-only, Offer and seller foreign key), stored in
  the publishing unit. `GET catalog/admin/offers/:offerId/review-checklist` shows `required`, the
  activities with their items, and the stored ticks. A bulk approval names no item, so a seller's
  first Offer with a checklist is skipped there (`offer.checklist-incomplete`). An Offer the
  risk-based policy publishes at once (no review step) is never ticked. Ticks are stored only at
  the first publication approval, never on later edits. As for sellers, the checklist is read before
  the publishing unit, so an item added in that moment is not required for that approval; an
  inactive activity the seller still carries keeps its items; a seller with no activity needs no
  tick.
- `PUT .../:id` (edit) may turn an activity off only while no seller carries it
  (`business-activity.in-use`, 409; unread usage is 503): otherwise the deactivate route moves the
  sellers first (ADR-0040 obligation 2).

## Offer review policy at first publication (ADR-0051, risk-based Offer approval slice 2)

A seller's Offer submit (`own-offer.submit`) no longer reads the Market's `approval-required`
(that setting now governs product revisions only). The pure policy
`domain/offer-review-policy.ts` decides, version `OFFER_REVIEW_POLICY_VERSION` (2 since slice 2c, 3 since slice 4): it returns the
reasons that send the Offer to the queue, empty meaning publish at once.

| Reason code          | Rule       | Source today                                                                                                              |
| -------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| `emergency-stop`     | R0         | the Market switch `offer-review-emergency-stop` (slice 2b), the seller's stop and the category stop (slice 4) |
| `probation`          | R1         | the seller's standing (slice 4): fewer approved products than N in the current epoch, and not Trusted                     |
| `certificate-badge`  | R2         | kept and requested badge types, while `catalog.offer-review.certificate-badges` is `review`                               |
| `handling`           | R3         | handling other than `SEALED_ORIGINAL`                                                                                     |
| `contact-text`       | R5         | a link, domain, e-mail, phone number (dates excluded), `@handle` or a messaging app name in any locale of the description |
| `full-review`        | R6         | the seller's full-review flag (sellers, SEL-25; slice 4)                                                                  |
| `sensitive-category` | R7         | "always review" on a category of the product or an ancestor (slice 4)                                                    |
| `review-all`         | mode `all` | the Market's mode is `all` and no other reason applies                                                                    |

Mode `off` publishes everything except during an emergency stop. The settings are read through
`SettingsFacade.offerReviewPolicy` outside the unit (port `OfferReviewInputs`); a failure answers
mode `all` (review everything). In the submit unit the decision is stored in
`catalog.offer_review_referrals` (insert-only; reasons, policy version, Offer version) and audited
as `catalog.offer.review-referred`. R4 (price against the reference) runs in pricing (slice 3).
The rules on edits are in the next section (slice 2c).

## Edits of a live Offer (risk-based Offer approval slice 2c)

`offerEditReviewReasons` (policy version 2) judges a seller's edit of a **published** Offer. It
watches three fields: the description, the handling and a new certification tag. While the
emergency stop is on (R0, owner decision 2026-11-25), every watched change is held with
`emergency-stop`, in every mode (the Market's stop, and since slice 4 the seller's and the category's). Without a stop, mode `off` holds nothing. Otherwise R2 (a new badge while `certificate-badges` is `review`), R3 (handling other
than `SEALED_ORIGINAL`) and R5 (contact text in any locale) hold the change; in mode `all` any
watched change is held (`review-all`), except a handling change back to `SEALED_ORIGINAL`, which
lowers the risk and is instant in every mode (Hadi, 2026-11-25). R1 and R6 are publication
rules and do not apply to edits; since slice 4, R7 holds a watched edit of an Offer whose product is
in an "always review" category (`sensitive-category`, owner answer 4). A settings read failure answers the safe
settings (mode `all`).

- Green: the edit applies as before, and an `edit` referral with no reason is stored and audited.
- Red: the fields the policy does not watch (SKU, condition) apply at once; the watched part is
  stored as one `catalog.offer_pending_changes` row (`pending`, one per Offer), the Offer's
  version goes up (no `offer_history` row), the referral carries the reasons and the change id,
  and `catalog.offer-change.held` is audited. The answer is `applied: false` with
  `pendingChangeId` and `reasons`. A tag add asks certification first, so a type that is not
  allowed is refused and never queued.
- While a change waits, another watched edit answers 409 `offer.change-pending` unless the body
  has `replacePending: true`: the old change is then `superseded` (cause `resubmitted`). Edits of
  fields that are not watched apply. Deleting the Offer, or an admin withdrawing its product,
  supersedes it (cause `offer-deleted`).
- Decisions: the seller withdraws (`POST catalog/seller/offers/:offerId/pending-change/withdraw`);
  a reviewer with the Offer approve key approves, requests changes or rejects
  (`POST catalog/admin/offer-changes/:changeId/{approve|request-changes|reject}`; a note of 1 to
  2000 characters is required for the last two, optional on approve) and lists the waiting changes
  (`GET catalog/admin/offer-changes`, keyset `afterId`/`limit`). Approve is all or nothing: the
  description is claim-text checked again, every kept and requested tag is asked fresh, and a
  refused tag fails the whole approval (`claim.tag-not-allowed`) with the change still waiting.
  Each decision is one conditional update on `status = 'pending'`, so two deciders cannot both
  win (`conflict.stale`). A held value the Offer refuses on approval answers 422
  `offer-change.invalid` and applies nothing.
- No self-decision (Hassan N3 on PR #1350): an admin never approves, requests changes on or
  rejects a change their own account submitted, nor from a Login-as-Seller session for its seller
  (or one naming no seller): 403 `offer-change.own-submission`. The domain refuses the first case
  too. A held edit made in an acting-as session records the admin behind it as the submitter.
- Audit (Hassan N1): `catalog.offer-change.held` and `.approved` carry the held handling as a
  lower-case code (`sealed-original`, `repacked`, `prepared`, `fresh`); `.approved` also carries
  the ids of the tags it added. The audit vocabulary has no kind for type codes that grow at run
  time, so the requested type codes stay on the change row (its proposal columns are immutable)
  and `changeId` names it. Never the description or the note.
- Bypass guard (Hassan S1 on PR #1350): `Offer.edit`, `setHandling`, `addTags` and
  `applyApprovedChange` refuse a watched change of a live Offer without a `ReviewClearance` issued
  for that Offer. The brand is a run-time one (`domain/review-clearance.ts` remembers what it
  issued in a module-private `WeakSet`), so a cast or a look-alike object never passes, and a
  clearance issued for another Offer is refused. `application/offer-review-clearance.ts` issues a
  policy clearance only from an opaque verdict made by running the policy (`OfferEditReview.verdict`)
  that found no reason, and an approval clearance only for a change approved in the unit.
  `test/contracts/catalog-review-clearance.contract.spec.ts` is an import allow-list over the
  syntax tree of every source file: only the named files may import the issuing functions.
- The seller's Offer read carries `pendingChange` (the latest change, or null). No event or
  notification is sent for a decision yet.

## Probation, Trusted and the review flags (risk-based Offer approval slice 4)

- **Standing** (`catalog.seller_review_standings`, one row per seller and Market, created by the
  first approval or send-back): epoch, target kind, Changes needed in a row, `trustedAt`,
  `trustLostAt`. Credits (`seller_review_credits`, insert-only) count one per **product** per
  epoch, so deleting and recreating an Offer gains nothing. N is the Market setting
  `probationOffers` (0 to 100; unreadable or out of bounds reads as 100). `trustStatusOf` is pure:
  Trusted when `trustedAt` is stamped, when the admin flag Trusted from start was switched on after
  the last revocation, or when the count meets the target (N, or ceil(N/2) after misconduct).
- **Writes**: `offer.approve` credits the product and stamps Trusted at the target, in the
  approval's unit (`catalog.seller-review.trusted` audited once); `offer.request-changes` counts a
  Changes needed, and the second in a row starts a new epoch from zero
  (`catalog.seller-review.restarted`); an approval breaks the row. Once Trusted, Changes needed
  are ignored. When N was lowered under a count, the next submit (or send-back) stamps
  `trustedAt`, so raising N later never demotes. Misconduct revocation is in the domain and tested,
  not wired yet. Lock order: the Offer row, then the standing; each UPDATE raises the version by
  one (the guard trigger allows nothing else).
- **Seller flags** (sellers, SEL-25; `seller_admin_settings` plus the insert-only
  `offer_review_flag_changes`): Trusted from start (`sellers.offer-review-trust.manage`, protected,
  step-up `sellers.offer-review-trust.change`), full review (`sellers.offer-review-full.manage`,
  no step-up, no default role) and the seller stop (`sellers.offer-review-stop.manage`, protected,
  step-up `sellers.offer-review-stop.change`). Routes `GET` and `PUT
  sellers/admin/:sellerId/offer-review[/trusted|/full-review|/stop]`; catalog reads them through
  `SellersFacade.offerReviewFlagsOf`.
- **Category flags** (`category_offer_review_flags`, `category_offer_review_changes`): "always
  review" (R7, `catalog.category-review.manage`, step-up `catalog.category-review.change`) and the
  category stop (R0, `catalog.offer-review-stop.manage`, step-up
  `catalog.offer-review-stop.change`), both inherited by sub-categories through the live category
  paths. Routes `PUT catalog/admin/categories/:categoryId/offer-review[-stop]`,
  `GET catalog/admin/offer-review/category-flags` and `GET
  catalog/admin/sellers/:sellerId/review-standing`.
- Every change takes `{ on, reason, expectedVersion }` (reason 1 to 500 characters, kept in the
  change log, never logged or audited; a stale version is 409 `conflict.stale`), is refused in an
  acting-as session, and spends the step-up proof in its own unit only when it changes something.
- **Edits**: the seller and category stops hold watched edits like the Market's stop, and
  "always review" now holds watched edits too (`sensitive-category`, owner answer 4).
- **Review fixes of PR #1358**:
  - A first publication with degraded facts is judged in the safe settings (mode `all`, badges
    reviewed), like an edit, so a stop that could not be read never publishes in mode `off`
    (Hassan M1).
  - What a seller is told (Hadi's decision (b) on Hassan S1): the edit, add-tag and set-handling
    answers and the seller's own read of a held change keep `certificate-badge`, `handling` and
    `contact-text`, and show every other reason once as `held-for-review`
    (`sellerReviewReasonsOf`). The referral and change rows and the admin views keep the full
    codes, so a seller never learns of a stop, its probation, full review or the "always review"
    categories.
  - N = 0 means "no probation" while it lasts (Hadi's decision (a) on Hassan S2): Trusted live,
    but `trustedAt` is stamped only when N >= 1 and the count meets the target, so raising N again
    puts sellers below it back in probation.
  - A standing row is inserted only in its start state (the guard trigger; Hassan N1).
  - The standing read needs `sellers.seller.view` as well as `catalog.product.approve`, since it
    shows the seller's flags (Hassan N2).
- **Fail closed**: the facts are read outside the decision's unit. Sellers unavailable: probation
  and full review; standing unreadable: probation; categories unreadable: sensitive category;
  each marks the facts `degraded`, and a degraded edit verdict uses mode `all`. A failure never
  invents a stop.

## The admin review queue APIs (risk-based Offer approval slice 5)

- **Edits super list** (`GET catalog/admin/offer-changes`, Hadi's decision 2): the page read of
  the review queue (`sort` `submitted`, `direction`, `page`, `pageSize`, `paging` from the
  Market's "List paging"; `total` in `pages` mode) next to the slice 2c keyset read (`afterId`,
  `limit`), never mixed. Filters `reasons` (any of, comma-separated), `sellerId`, `categoryId`
  (the product's published revision, exact category), `submittedFrom`/`submittedTo` (the age)
  and `q` (the review queue's rules and escaping). `totalPending` is the tab count. Each row also
  carries `live` (the Offer's description, handling and open tag types now), `offer`, `product`,
  `storeName` and the caller's `actions`. Export at `offer-changes/export` (CSV, XLSX; codes and
  labels only, never the proposed description); one change by id at `offer-changes/:changeId`.
  No new index: the filters run on the few pending rows the `(market_id, status, submitted_at,
  id)` index picks.
- **First publications**: review queue Offer rows carry `reasons` (the latest first-publication
  referral) and `tagTypes` (open tags), for the chips and the bulk check.
- **Bulk approval of Offers** (Hadi's decision 3) is enforced in `review-queue.bulk-decide`: only
  `probation` (R1), `full-review` (R6) and `certificate-badge` (R2) when every R2 row of the batch
  is one seller's with one certificate type. Other rows are `skipped` with
  `review.bulk-not-allowed` and `blockers`, `review.bulk-certificate-mixed`, or
  `review.reasons-unknown` (no stored decision; fail closed). Offer results carry the product
  `name`. If the reasons cannot be read, an approval is refused whole (503); a send-back goes on.
- **Bulk approve re-reads the R0 stops** (Hassan M1, PR 1364): for every row it reads the Market
  emergency stop, the seller's review stop and the category stops (ancestors and merges, as the
  slice 4 policy). A stopped row is `skipped` with `review.bulk-not-allowed` and `emergency-stop`
  first in its blockers; if any stop cannot be read the whole approve is refused (503,
  fail closed). A row with no verdict is skipped as `offer.not-found`; stored first-publication
  reasons are used only when their Offer version equals the row's and the current version,
  otherwise `review.reasons-unknown`.
- **Stop banner** (`GET catalog/admin/offer-review/stops`): the Market stop and how many sellers
  (sellers facade `offerReviewStoppedSellerCount`, needs `sellers.seller.view`) and categories
  have their stop on; a part that cannot be read is null.
- First-publication reject is deferred (Hadi's decision 1; FE-20261125-offer-first-publication-reject).
- **Super list gaps closed** (CLAUDE.md rule 14): the review queue takes the Offer filters
  `reasons` (Offers whose latest first-publication referral carries any of them; resolved in the
  read unit to the waiting Offer ids, so an earlier submit's reasons never match) and
  `categoryId` (the product's published revision); both keep Offers only and are refused
  (`not-allowed`) with `kind=product-revision` or a revision filter, and the export takes them
  too. Both lists answer `sellers` (the stores with rows of the kinds kept, whatever the other
  filters; at most 100, `sellersCapped` beyond) as the seller filter's options; the panel takes
  the category options from `catalog/categories`, as the Products list. The Edits list has saved
  filters of its own (`admin.catalog.offer-changes`: `reasons`, `age` preset, `sellerId`,
  `categoryId`, `q`); `admin.catalog.review-queue` also keeps `reasons` and `categoryId`.

## Post-publication review (risk-based Offer approval slice 6)

An Offer published at once can still be checked after it went live, while it sells (ADR-0051).
Built from `/mnt/project-files/handoffs/offer-approval-6-spec.md`.

- **Tables** (migration `20261126000000_catalog_offer_post_reviews`):
  - `offer_post_reviews` holds one row per check, with `reasons` (`sample`, `price-no-reference`,
    `price-reference-unavailable`, `price-recheck-outside`), the sample's effective percent and
    `sample_doubled`. A row is born `open` at version 1. While open it only gains reasons (each
    once), and the sample columns are set once. It is decided once (`approved` | `taken-down`)
    and never deleted (guard trigger). One open row per Offer (partial unique).
  - `offer_post_review_reasons` is insert-only and keyed on (Market, Offer, reason, source). It
    makes every intake idempotent. The source is the pricing record id or `offer-version:N`.
  - `offer_pending_changes.superseded_cause` gains `taken-down`.
- **Sample at the submit.** It runs in the submit unit, after the Offer row, only for an Offer
  published at once.
  - The draw is HMAC-SHA-256 under an HKDF key of its own (info `catalog.offer-review-sampling`)
    over (Market, Offer, saved version), scaled to a bucket 0..9999. It is drawn when the bucket
    is under percent × 100.
  - The percent comes from the Market setting `samplingPercent`. An absent or invalid percent is
    the safe 100.
  - The percent is doubled (at most 100) for 30 days (720 h) after the seller became Trusted.
    This includes the submit that stamps Trusted.
  - A sampler failure counts as drawn and logs a code only.
  - Degraded facts already queue the Offer (safe settings), so it is never drawn.
  - Nothing reaches the seller. The answer is still `{ published }`. The audit
    `catalog.offer.review-referred` gains `sampled` (null when queued). `OFFER_REVIEW_POLICY_VERSION`
    is 4.
- **R6 on resubmit.** The review facts read `everTakenDown` for the Offer. A take-down, or a
  failed read, sets `fullReview`; a failed read also sets `degraded`. The facts also answer
  `trustedSince`.
- **Price reasons** come from pricing through `CatalogFacade.referOfferForPostReview`
  (`catalog.offer-post-review-refer`, system). The record id is the source. An unknown, deleted
  or mismatched Offer answers `post-review.offer-gone` with nothing written. A lost race is
  asked again three times, then `conflict.retry` makes the delivery retry.
- **Admin routes** under `catalog/admin/offer-post-reviews`. All are no-store, and each logs
  only its code, the Market and the correlation id.
  - **List.** `GET` is a super list with `status` (default `open`, `all`), `reasons`,
    `sellerId`, `categoryId`, `openedFrom`/`openedTo`, `q`, sort `opened` | `decided`, page
    1..20 and pageSize 1..50. It answers `totalOpen` and `sellers`.
  - **Export.** `GET export` gives CSV or XLSX, never the note.
  - **One row.** `GET :id` adds `note` only for a caller holding `catalog.product.approve`.
  - **Approve.** `POST :id/approve` needs `catalog.product.approve`. The note is optional. It
    still closes a row whose Offer is not live any more.
  - **Take down.** `POST :id/take-down` needs approve and `catalog.product.delete`, and is
    refused in any Login-as-Seller session. The body is `version`, `reasonCode`, `misconduct`
    and a required `note`.
    - The Offer goes `changes-needed`, unlisted, with `catalog.offer-changes-requested.v1` and
      `catalog.offer-listing-changed.v1`.
    - Its held edit is superseded (`taken-down`).
    - `misconduct` revokes Trusted. A seller with no standing gets one started.
    - The audit `catalog.offer.taken-down` holds codes only.
  - **Bulk approve.** `POST bulk-approve` takes 1..50 rows, uses the shared bulk kit (`done`,
    `skipped`, `failed`) and adds the product `name`.
  - **Own submission.** An admin behind one of the Offer's submits (Offer history, actor or
    acting admin) is refused with `post-review.own-submission` (403). The submit now records
    `acting_admin_account_id`.
- **Saved filters:** `admin.catalog.offer-post-reviews` (`status`, `reasons`, `age` preset,
  `sellerId`, `categoryId`, `q`).
- **Audit actions:** `catalog.offer.post-review-approved`, `catalog.offer.taken-down`,
  `catalog.seller-review.trust-revoked`. The note is never audited or logged.
- **Indexes and guards (review fixes).**
  - The list has `(market, opened_at, id)`, `(market, seller, opened_at, id)` and
    `(market, status, seller)`. The decided sort uses a partial index on
    `(market, status, decided_at, opened_at, id) WHERE status <> 'open'`, so `nulls last` is
    sent only when no status filter is set.
  - A CHECK ties the source to the reason: `sample` takes `offer-version:N`, a price reason a
    record id.
  - The reasons guard accepts a row only for an open review of the same Offer that carries
    that reason.
  - `product_id` is not bound to the Offer's product by a key. An Offer's product can change
    (offer-moved), so the row keeps the product at the time it opened.
- **Approve and bulk approve** refuse any Login-as-Seller session (`access.denied`), as the
  take-down does. The bulk name read is one query.
- **Misconduct revocation** stamps the instant after the standing lock. If a racing take-down
  already stamped a later or equal `trustLostAt`, it uses that plus 1 ms, so the second
  take-down never fails.
- **Sample timing (Hassan L1).** The sample stays in the submit unit; a sampled and an
  unsampled submit answer byte for byte the same (e2e). The residual risk: the sample write
  adds a few queries, and its rare failure (guard window, three lost races) fails the whole
  submit. A seller could, with statistics, tell a sampled submit by its time or by a retry.
  Moving the open to a catalog outbox event would remove this; it is not done now.
- **Carry (Hassan L3).** The own-submission rule reads only the Offer's submit history, not
  the admin behind a pricing record. With SEL-08 an admin acting as the seller could set a
  price and approve its price row. It must close before SEL-08:
  FE-20261126-post-review-price-author-own-submission.
- **Deferred:** the price and median column on the list (catalog stores codes only; pricing's
  read would need a facade for it), FE-20261125-post-review-price-column.

## Seller view of a take-down and probation (risk-based Offer approval slice 7)

- **Take-down notice.** `GET catalog/seller/offers/:id` carries `takeDown: { reasonCode, at }`
  (else null). It is set only when the Offer is `changes-needed`, `firstPublishedAt` is set and
  the take-down came at or after the Offer's last submit (`submittedAt`). That tells a take-down
  from a first-publication send-back, and from a send-back of the resubmit that followed a
  take-down (Sajad B1). The data is the latest
  `taken-down` row's `decision_reason_code` and `decided_at` (`latestTakeDownOf`). The admin
  note, the misconduct flag, the sampling figures and every other row column are never read.
  The panel says "Taken down. This offer was taken off sale. Reason: {reason}. Fix it and
  submit again. Orders already placed will still ship." An unknown code reads as "see the email
  we sent you", never the raw code. The list read does not carry `takeDown`.
- **Probation progress.** `GET catalog/seller/review-standing` (key `catalog.own-product.view`,
  seller population) answers `{ status, count, target, restarted }` and nothing else: no epoch,
  admin flags, Trusted source or date, so a seller never learns how long double sampling runs.
  `trustStatusOf` is the same as the admin read. A failed read, including sellers not
  answering the flags, is 503 and the panel shows no bar (never a misleading "0 of N"). Trusted
  answers `count 0, target 0`. `restarted` is the shorter target after a misconduct take-down.
- **Panel.** English LTR. The bar shows on the Offers page and on an Offer's page, only in
  probation. It says "N of M offers checked" and that new offers may wait for review, never why.
- **What a seller never sees:** sampling (a sampled submit looks like any other), the admin
  take-down note, probation or R6/R7 as a reason (they stay `held-for-review`).
- **Not in this slice:** the pre-submit preview went in its own PR (slice 7b, next section).
- **Deferred:** the notice is gone once the seller edits and the Offer returns to draft:
  FE-20261126-taken-down-notice-after-edit.

## Pre-submit preview (risk-based Offer approval slice 7b)

Built from `/mnt/project-files/handoffs/offer-approval-7b-preview-handoff.md` (design 9.5 a).

- **Route.** `POST catalog/seller/offers/:id/submit-preview` (`catalog.own-offer-submit-preview`,
  key `catalog.own-product.edit`, seller population, a seller who may sell). The same optional
  closed body as submit (`requestedTags`). No-store. Answer `{ outcome: 'publish' | 'review',
  reasons }`, reasons empty for `publish`.
- **Same rules, one function.** Submit and preview both judge through
  `application/first-publication-review.ts` (`judgeFirstPublication`): the same settings and facts
  readers, the same safe-settings rule for degraded facts, then `offerReviewReasons`. The guards are
  the submit's, in its order (byte-identical `offer.not-found`, `offer.not-submittable`,
  `offer.handling-missing`, `offer.product-not-published`, `type.not-allowed`, `tag.type-unknown`).
- **Writes nothing.** The use case has no referral store, audit, outbox, sampler, post-review,
  probation or Offer save among its dependencies. The only writes are the seller's preview counters
  and the contact-text mark below.
- **Contact-text mark (security M1 and N1 of PR 1376).** The preview tells `contact-text`, so a
  seller could edit a description until the filter stops matching, unseen. A preview that answers
  `contact-text` counts `submit-preview-contact.seller.month` on the seller: 30 days from the latest
  such preview (each one restarts the window, `RateLimit.restartsOnUse`); never refused; the
  48-hour purge keeps an open mark and deletes it 48 hours after it closed. Two paths read it
  (`application/offer-post-review/preview-contact-mark.ts`, `RateCounterWindows.isOpen`, before
  the unit): the submit, for an Offer published at once, and the edit of a live Offer (also the
  import row edit), for a new description applied at once. Either writes the post-publication
  reason `preview-contact-text`, keyed `offer-version:N` like a sample. Neither answer changes, so
  the seller is not told. A mark that cannot be written makes the preview 503; a mark that cannot
  be read counts as set. Keyed on the seller, not the Offer, so a throwaway draft cannot carry the
  probe. An admin's preview in an acting-as session marks the seller too (more review, never less).
  Rotating the catalog rate-counter secret changes every key hash, so all open marks are lost (as
  are the rate windows). Migration `20261126050000_catalog_preview_contact_mark` widens the kind
  CHECK and the post-review reason CHECKs; the admin list shows "Contact details seen in a recent
  preview".
- **What it never says.**
  - Sampling: the sampler is not called, so a sampled and an unsampled Offer answer byte for byte
    the same.
  - R0, R1, R6, R7 and mode `all`: one `held-for-review`. `sellerReviewReasonsOf` now answers in the
    fixed seller order (told reasons, then `held-for-review` last), so the position of
    `held-for-review` no longer tells a stop or probation (before `handling` in the policy) from R6
    or R7 (after it). This also changes the order in the edit answers and the seller's read of a held
    change.
  - Contact text: the rule name only, never the matched text. The log line holds only the outcome.
  - R4: never measured here. Pricing holds a first price outside the band when it is written, and
    the price row already shows it held. The panel adds "A price on this offer is waiting for our
    check" from that row, with no number. A price inside the band and a price with no reference
    give the same `publish`.
- **Fail closed.** A settings read that failed (`OfferReviewSettings.degraded`, set only on the safe
  answer) or degraded facts answer `access.unavailable` (503), never a guess.
- **Not repeated.** The claim-text control and the badge checks (submit runs them, with their own
  refusals), so the preview spends no claim-text budget and asks certification nothing.
- **Panel.** English LTR, on a draft's page above Submit: one dry run when the page opens. "Goes on
  sale when you submit", or "We'll check this offer first" with a line only for a badge, handling or
  contact text. Always "This is a guide, not a promise". A failure or an unknown answer reads "We
  couldn't check this offer right now. You can still submit it."
- **Deferred:** the preview for watched edits of a live Offer
  (FE-20261126-offer-preview-watched-edits), the claim-text and badge checks in the preview
  (FE-20261126-offer-preview-claim-checks), and watching for R7 or a category emergency stop being
  inferred through previews (FE-20261126-offer-preview-r7-inference). R4 probing stays FE-20261125-r4-median-probing.

## Photo studio background removal by membership plan (photo studio phase 2d)

- catalog depends on memberships for one answer only: `MEMBERSHIPS_FACADE.sellerEntitlements`
  (system actor, read on each photo by the photo worker, fail closed) behind the port
  `PhotoStudioEntitlements` (adapter `MembershipsPhotoStudioEntitlements`). It reads only
  `photoStudio` (`catalog.photo-studio`), never a plan code. memberships does not import catalog.
- Order: the Market's cutout switch and caps (3.19g of the data design) first, then the seller's
  `photoStudio` (override, else plan row, else plan default). The count is
  `photo_studio_seller_cutouts` (data design 3.19h).

## Attribute revision history reads (revision history design, phase 1)

Four admin reads, all `catalog.attribute.view`, admin population, read-only, no-store, under
`catalog/admin/attributes/:attributeId`:

- `GET …/revisions`: newest first; each item has `no`, `at`, `by { kind, displayName }`, `source`
  (`seed` or `admin`), `bulk` (more than 20 changes), `created` (revision 1) and `summary`
  (count per group: settings, added, removed, changed, translations). Keyset paged by `after`
  (from `next`), `limit` 1 to 50, `bulkOnly=true`.
- `GET …/revisions/:revisionNo/changes`: the changes of one revision in display order, filtered by
  `group` and `q`, offset paged, `limit` 1 to 200. Fetched when a card opens and for "Show all N".
- `GET …/changes`: one row per change across revisions (the Changes view); filters `group`, `q`,
  `revision`, `from`, `to`; cursor `<revision>.<offset>`. A request reads at most 200 revisions and
  then hands back a cursor, so a long history is paged, never cut (replaces `ATTRIBUTE_HISTORY_MAX`
  for the History tab; `attribute.admin-get` keeps its newest-100 `history` for older clients).
- `GET …/changes/export`: CSV or XLSX of the same rows; over 20,000 rows is `batch.too-large`.

Values are worded on the server (`attribute-history-views.ts`): empty is "—", booleans Yes/No,
`Longest text: 80 → No limit`. Authors are named through `ChangeActorSource` (identity's
`changeActors`: an admin sees admin display names; the seed is `system`); if identity cannot answer,
the read fails as `access.unavailable` instead of guessing. Deferred (register, `FE-20261219-
revision-history-*`): compare any two revisions, restore for attributes and categories, certificate
type history, a "who" filter on the Changes view.

### Attribute History tab (revision history design, phase 1, UI)
- The History tab of an attribute (`apps/admin/src/attributes/attribute-revisions.tsx`) replaces the old 100-line list. It reads the four routes above through the admin BFF (`attributes/:id/revisions`, `/changes`, `/changes/export`).
- The BFF relay cannot pass a numeric path segment, so the per-revision changes of a card are read with `changes?revision=&group=`; the `revisions/:revisionNo/changes` route stays for other callers.
- Shared pieces for the next phases live in `packages/ui/src/revision-history` (RevisionCard, ChangeGroup, RevisionTimeline, changesColumns). A page maps its API onto them and brings its own wording.
- Not built in this phase (registered as FE-20261219-revision-history-*): date filter, Timeline search, "who" filter.
- Phase 1b: the Changes view is a full super list (`PagedSuperList`): `GET .../changes` follows the list query contract (`sort=revision`, `direction`, `page`, `pageSize`, `paging`; total in `pages` mode; more than 10,000 matching changes are refused as `validation.failed` on `q`), the list key `admin.catalog.attribute-changes` is registered for saved personal and shared filters (`group`), and export uses the same filters. The old `after`/`limit` keyset read is gone.

## Category revision history reads (revision history design, phase 2)

Three admin reads, all `catalog.category-tree.view`, admin population, read-only, no-store, under
`catalog/admin/categories/:categoryId`, with the same shapes as the attribute reads:

- `GET …/revisions`: newest first, keyset paged by `after`, `limit` 1 to 50, `bulkOnly=true`. No
  cap (the detail read keeps its newest-200 `revisions` for older clients, `CATEGORY_HISTORY_LIMIT`).
- `GET …/changes`: the Changes super list (list query contract; filters `group`, `q`, `revision`,
  `from`, `to`); saved filters under the list key `admin.catalog.category-changes`.
- `GET …/changes/export`: CSV or XLSX (`category-changes-<date>`); over 20,000 rows is
  `batch.too-large`.

A category revision stores its kind, parent, reason and texts only, so what changed is derived by
comparing it with the revision before (`category-history-views.ts`): Parent (named by its current
name in the Market's default locale, "Top level", or "A removed category"), Name and Short
description per locale (Translations), keywords added or removed (chips), Reason. The kind adds
what is not stored: Visible on storefront (hidden or shown), Status (archived, discarded, merged
into the current merge target), Position among siblings, Slug (before and after from
`platform_category_slug_history`, matched on the retirement instant), and "SEO or menu settings:
Changed" for a details save that changed no text. Revision 1 lists what the category was created
with. The walking, paging and naming code is shared with attributes in
`application/history/revision-history-read.ts`; the groups and limits in
`revision-history-views.ts`. Deferred: store SEO, menu flag and position per revision so their
before and after can be shown (`FE-20261219-revision-history-category-settings-values`).

## Food rules at submit and food data gaps (diet and allergen plan, DA1 part 4, 2026-12-19)

- **Submit.** `FreezeRevision` now runs `foodFactsRevisionIssues` (in `domain/food-facts.ts`)
  after the attribute check, for a feature set that has the Food facts group (its "Contains"
  field; the field's options are the Market's allergen list). A submit is refused as
  `revision.not-ready` for an allergen in both "Contains" and "May contain"
  (`food-facts.contains-and-may-contain`), a declared diet the allergens contradict
  (`food-facts.diet-conflict`), an allergen the Market does not list, a panel row without its
  basis (`food-facts.basis-required`), and panel rows that cannot sit together (sugars over
  carbohydrate, saturated over total fat, protein + fat + carbohydrate over 100 g). The path is
  the attribute the seller fixes; one issue per path and rule. Values are never echoed. The
  energy warning (`food-facts.energy-mismatch`) does not refuse: the Diet review queue (DA2)
  takes it. Stored revisions are never judged again; the rules apply from the next submit.
- **Missing details.** `details=food` on the Missing details list and its export lists food
  products whose allergen statement is not marked complete (`food.allergens-incomplete`) or
  whose nutrition panel is empty (`food.nutrition-missing`). These are coverage gaps (decision
  ت۶: the panel is optional) and never hold back a submit or take a product off sale, so the
  default `details=required` view is unchanged. "Email sellers" still mails only required
  details: food gaps wait for their own seller text (register `FE-20261219-food-gaps-email-sellers`).
  The admin banner and intro of the report now say "a detail now asked for" (the open Core item:
  the storage temperature is not an attribute).
- **Not here.** The shop-level "may contain" (`SellersFacade.handledAllergensOf`) is read where
  the facts are shown (DA2 `dietFacts`, DA4), fail closed; the import pre-check of the food rules
  waits for the import columns (register `FE-20261219-food-facts-import-precheck`).

## Diet review queue (diet and allergen plan, DA2 part 1, 2026-12-19)

- **What waits.** After a product revision is published, catalog's own subscriber of
  `catalog.product-revision-published.v1` (`catalog.diet-review-intake`, system actor) reads the
  product's CURRENT published revision and decides from its food facts alone
  (`domain/diet-review.ts`): a legal content claim (gluten-free, lactose-free:
  `legal-claim`), any complete allergen statement (it claims the absence of every mandatory
  allergen it leaves out: `high-risk-allergen`; the high-risk ones, peanut, each tree nut,
  sesame, fish, crustacean, mollusc, milk and egg, are what the admin checks first), the
  `no-animal-ingredients` diet (reads as free from milk and egg: `animal-free-claim`), an energy
  that does not read against the macros (`energy-mismatch`, the DA1 warning), or, for facts with
  none of these, the keyed 5% sample (`sample`; HMAC under its own HKDF label of the catalog
  secret, over Market, product and facts fingerprint, so the same facts always draw the same
  way). `buyer-report` and `label-mismatch` are in the code list for DA2 parts 3 and 5.
- **Fingerprint.** A row is bound to one set of facts by `facts_hash` (sha256 of the canonical
  facts: sorted codes, the statement flag, the basis, the nutrition rows and the ingredients
  text). Same facts again (a redelivery, a revision that changed something else) change nothing;
  changed facts supersede the open row (`superseded`, no decider) and open a new one if they need
  it; facts an admin already decided never reopen (a rejected seller changes the facts to be
  reviewed again; asking for a new review of the same facts is FE-20261219-diet-review-ask-again).
  `owner_seller_id` is the owner at intake time, never updated (a later ownership change shows
  the old owner on the row; the product read shows the current one).
- **Decisions.** `GET/POST catalog/admin/diet-reviews[/:id[/approve|/reject]]`, admin only:
  list (`catalog.product.view`; status, reasons, seller, scope; opened/decided sort; pages with
  total), read with the facts (note only for a decider), approve or reject with a reason code
  (`catalog.product.approve`; never in a Login-as-Seller session; the author of the revision
  under review is `diet-review.own-submission`; stale version is `conflict.stale`). Audit
  `catalog.product.diet-review-approved|rejected` (ids and the reason code; the note never).
- **Super list routes (DA3).** The list also takes `q` (product code, published name in the
  Market default locale, or a public store name through `sellers.searchStoreNames`), `openedFrom`
  / `openedTo`, and answers `sellers` (the seller filter options, at most 100) and
  `searchCapped` (and `sellersCapped`). The search matches the current published name, the
  name the row shows. `GET .../export` (csv or xlsx, through the list use case, at most 1,000 rows;
  ids, codes and names only, never a food value or the note). `POST .../bulk-approve`
  (`{ items: [{ id, version }] }`, 1 to 50): each row runs the single approve use case, so the
  shared `decideDietReview` keeps the own-revision refusal, the version check and one audit row
  per row; a row not decidable now is `skipped` with its code; refused whole in Login as Seller.
  No bulk reject (a rejection names its reason per row). Saved filters: list key
  `admin.catalog.diet-reviews` (status, reasons, scope, age preset, seller, `q`).
- **What it means for buyers (DA2 part 2).** Restrictive facts ("contains", "may contain") show at
  once; permissive ones ("free from", diet labels) show only when no row with the current
  fingerprint is open and either the facts need no review or the latest decision on them
  approved (`permissiveFactsShown`, fail closed). `dietFacts` and the search document read it.
- **Table.** `catalog.product_diet_reviews` (migration 20261219210000): one open row per product
  (partial unique), guard trigger (born open at version 1, only gains reasons while open, decided
  once, never deleted), column grants. Growth: one row per fact change that needs review plus
  the 5% sample, so a few rows per food product a year; decided rows stay as history. Not yet:
  the event that reindexes search after a decision (DA2).

## Diet facts for buyers (diet and allergen plan, DA2 part 2, 2026-12-19)

- **`CatalogFacade.dietFacts(context, offerIds)`** (at most 200 ids; rule `anonymous` for request
  actors, `system` for jobs, `catalog.diet-facts[-system]`): per published Offer, the facts of its
  product's PUBLISHED revision. `recorded: false` when the product holds no food facts (never read
  as "free from anything"). In-process only; search (part 3) and the assistant use it.
- **What shows.** "Contains" and "may contain" at once (every known allergen code, in the shared
  list's order, even one the Market no longer offers: hiding a declared allergen is never safe).
  The complete statement, "free from" and the diet labels only when the facts need no review or the
  latest decision on these very facts approved them, and no row with them is open
  (`permissiveFactsShown`). Whether they need review is worked out at read time with the intake's
  rules (Hassan on PR 1962): a product the intake has not reached yet hides them too; a sampler
  error counts as drawn; a review state the read did not answer counts as open.
- **"Free from"** = the Market's allergen list (the active options of the published `food-contains`
  definition) minus "contains" and the effective "may contain"; only with a complete statement.
- **Shop level** (decision P2): the seller's `handledAllergensOf` is added to "may contain" on every
  Offer whose goods are handled on site: any handling but `SEALED_ORIGINAL`, and an Offer with no
  handling yet (fail closed). If the sellers' read fails, the whole call is `catalog.unavailable`.
- **Diet labels and the shop level.** An approved "vegan" can show beside a shop-level "may contain
  milk": a precautionary "may contain" does not cancel a diet declaration (the usual label practice),
  and "free from" already leaves the shop level out. The buyer's own allergy check (DA4) reads
  "may contain" separately.
- **Computed labels** (low-sugar, low-salt, low-carb) come from the nutrition panel and the
  Market's thresholds (`SettingsFacade.foodDataSettings`); a failed read means no label.
- **Not here.** The buyer display switch `food-buyer-display` (PR 1967) is applied where the facts
  are shown (storefront, search filters), not in this facade.
- **Decided event.** `decideDietReview` appends `catalog.diet-review-decided.v1` (ids and the
  outcome, aggregate `diet-review` at the row's new version) in the decision's unit, so search
  re-indexes the product's Offers (DA2 part 3; docs/modules/search/search.md).
- **Handling event.** A published Offer whose handling changes (`setHandling`, or
  `applyApprovedChange` of a held change) raises `catalog.offer-handling-changed.v1` (offer id only)
  at the Offer's next version, so search re-indexes it: the shop-level "may contain" follows the
  handling. A draft, or a save with the same handling, raises nothing.


## Last verified date of food facts (diet and allergen plan, DA2 part 4, 2026-12-20)

- **Record.** `catalog.product_food_verifications` (migration 20261220060000), one row per product:
  the facts fingerprint, `verified_at`, `source` (`publish` | `confirm`), the confirming account,
  `reminded_at` (for the yearly reminder) and a version. Never deleted (triggers). No backfill: a
  row comes with the next publish of the facts or a confirmation.
- **Publish.** `catalog.food-verification-intake` (system, catalog's second subscriber of
  `catalog.product-revision-published.v1`) reads the current published revision: changed facts
  are verified by the publish (the seller signed the label statement on submit) and the year
  starts again; the same facts keep their date. A row of older facts never verifies newer ones.
- **Read and confirm.** Seller (own SELLER products): `GET` and `POST .../confirm` on
  `catalog/seller/products/:productId/food-verification` (`catalog.own-food-verification`,
  `catalog.own-product.view`; `catalog.own-food-facts-confirm`, `catalog.own-product.edit`).
  Admin (PLATFORM products): `catalog/admin/platform-products/:productId/food-verification`
  (`catalog.product.view`; `catalog.platform-product.edit`). Answer: `factsHash`, `verifiedAt`,
  `source`, `dueAt` (365 days later), `due`. The confirmation names the `factsHash` read; changed
  facts are `catalog.food-facts-changed` (409). Never in an acting-as session. Another owner's,
  another Market's, an unpublished product or one without food facts is `catalog.product-not-found`.
- **Early confirmation is allowed on purpose.** The owner may confirm before the year is up; the
  date only says when someone last stood behind the facts, so a fresh confirmation is true. Each
  publish of changed facts also restarts the year. A buyer display of the date must tell `publish`
  from `confirm` (see the FE item); the admin confirm carries no buyer badge, so it has no step-up
  (to revisit with that display).
- **Yearly reminder.** Job `catalog.send-food-facts-reminders` (every 6 hours per Market, use case
  of the same name, rule `system`) takes SELLER products, published, whose facts were verified 365
  days ago or more and not reminded since (at most 200 a run, oldest first). Each, in its own unit
  conditional on the row's version, gets `reminded_at` and one
  `catalog.food-facts-confirmation-due.v1` `{productId, sellerId}`, only when the product still
  shows the facts the row verified; otherwise the row is marked without an event, so it never
  heads the next scan (changed facts get a new row from the intake). Notifications turns it into the seller's in-app notice
  `seller.food-facts-confirmation-due` (product id only, `catalog.own-product.view`), which opens
  the product. A publish of changed facts or a confirmation clears `reminded_at`, so the next year
  reminds again. No email (seller mail text needs the owner). PLATFORM products are not reminded.
- **Seller panel (DA3 part 5b).** The Food facts card of the seller product form shows the last
  confirmed date and a "Still correct?" button (`FoodVerificationLine`): it reads the route above,
  posts `{factsHash}`, and on `catalog.food-facts-changed` (409) reads again and asks the seller to
  check. It confirms the facts the shop shows, not unsaved values of the form. The relay passes the
  two routes. Not yet: the admin product form
  (FE-20261222-admin-food-still-correct-button); showing the date to buyers
  (FE-20261220-food-last-verified-buyer-display).

## Buyer report of a mistake in food facts (diet and allergen plan, DA2 part 4, 2026-12-20)

- **Route.** `POST /catalog/food-facts/reports` (use case `catalog.report-diet-mistake`, rule
  `own-resources`, customer session only, never acting-as; CSRF; closed JSON body
  `{ productId, reason }`; `no-store`). Reason codes only (`domain/diet-report.ts`):
  allergen-not-listed, allergen-listed-wrongly, diet-label-wrong, nutrition-wrong,
  ingredients-wrong, other. No free text reaches the admin, the seller or a log.
- **Refusals.** `catalog.food-data-off` (404) while the buyer display switch is off or unreadable;
  `catalog.product-not-found` (404) for a product not published in the Market or without food
  facts; `catalog.diet-report-limit` (429) past 20 reports of the account in 24 hours
  (FE-20261220-diet-report-daily-cap-setting); `conflict.retry` (409) after 3 lost races.
- **Effect.** One unit: the report is about the product's current published facts (its fingerprint).
  The same account reporting the same facts again changes nothing (one row per account and facts).
  An open row of these facts gains `buyer-report`; otherwise a new row opens with `buyer-report` and
  the rules' reasons (also for facts an admin approved before; an open row of older facts is
  superseded) and `catalog.diet-review-reported.v1` makes search re-index the product, so its
  permissive facts hide until an admin decides. One report is enough: hiding a permissive fact is
  the safe side (FE-20261220-diet-report-threshold-after-approval).
- **Abuse signal** (FE-20261220-diet-report-abuse-signal, 2026-12-20). A report that opens a row of
  facts whose latest decision on the same fingerprint is `approved` is stored with
  `reopened_approval` and logs `diet-report.reopened` (codes only). The admin view's
  `buyerReports` adds `reopenedApproval` (a report of the row did that) and `frequentReporters`:
  how many of the row's reports came from accounts with at least 10 reports in the last 7 days
  (`FREQUENT_REPORTER_*` in `domain/diet-report.ts`). No account id ever leaves the repository; a
  list of such accounts is FE-20261220-diet-report-reporter-list. The admin Diet review drawer
  shows a "Buyer reports" section (per reason, both signals) when a row has reports.
- **Retention and erasure** (FE-20261220-diet-report-retention-erasure; owner decision 2026-12-20).
  A report is kept as long as the law rule `diet-reports` says (ADR-0076; two years to start with): job `catalog.purge-diet-reports`
  (every 6 hours per Market, use case of the same name, rule `system`) deletes older reports in
  units of 500, at most 20 units a run, edge = now minus that many calendar years (UTC) and one day. The
  Diet review rows stay with `buyer-report`; only their counts shrink. Account erasure: the
  customers deletion job calls `CatalogPrivacyFacade.forgetDietReporter` (use case
  `catalog.forget-diet-reporter`, rule `system`) after reviews detach the author; it sets
  `account_id` to NULL on every report of the account in the Market and keeps the reasons (a
  failure leaves the deletion request `executing`, repeated later). The guard trusts the app for
  `reported_at` (FE-20261220-diet-report-reported-at-guard).
- **Rejected facts stay hidden.** `permissiveFactsShown` now hides facts whose latest decision on
  the same fingerprint is `rejected`, also facts the rules alone send to no review.
- **Seller edits.** When newer facts supersede an open row that holds `buyer-report`, the intake
  opens a row of the new facts with `buyer-report` too: an edit does not clear a report. Exception:
  an edit back to facts an admin already decided opens nothing; that decision stands.
- **Daily cap.** Best-effort: the count and the insert are two steps, so parallel requests of one
  account can pass 20 by a few. Each still needs its own facts and product. The window is the last
  24 hours inclusive of its start (`reported_at >= now - 24h`).
- **Races** (FE-20261220-diet-report-race-tests, tested in `catalog-diet-reports.db-spec.ts`): the
  same buyer twice at once stores one report and one row; two buyers at once open one row (the
  loser's insert meets the partial unique, retries and joins it); an open row of older facts is
  superseded by a report on the newer published facts; an edit back to facts an admin decided
  supersedes the reported row and opens nothing.
- **Admin view.** `GET catalog/admin/diet-reviews/:id` answers `buyerReports: { count, reasons }`.
- **Storage.** `catalog.product_diet_reports` (migration 20261220090000), unique (market, product,
  facts_hash, account), the account id of identity without a key. Since migration 20261220150000
  the row trigger `product_diet_reports_guard` refuses every UPDATE but `account_id` to NULL with
  every other column unchanged, and every DELETE of a report younger than one year, the least the rule allows (the database's
  clock); TRUNCATE stays refused. `mondapac_app` holds UPDATE (`account_id`) and DELETE.
- **Storefront (DA4).** "Report a mistake" under the product page's Food and nutrition details
  (`apps/web` `src/product/food-report.tsx`): a signed-in buyer picks one of the six reasons (radio
  choices, no free text) and the browser sends it through the session relay (POST allow-list entry
  `catalog/food-facts/reports`) with the session's CSRF token. A guest sees a sign-in link instead.
  Shown only while the section shows facts (an Offer's facts recorded, or a label panel), so the
  switch off, a failed read or a product without facts draws nothing. Each refusal has its own
  words (daily cap, food data off or product gone, session ended, any other failure).

## Food label photo reading (diet and allergen plan 8b, DA2 part 5, 2026-12-20)

ADR-0061. A seller gives a photo of a food pack's label; the AI capability `catalog.label-read`
(vision, seller-scoped, no tools, data category `product-label`) copies what is printed into a
draft of the Food facts card. Nothing is stored; the seller panel puts each value into the form
marked "Read from label" and it is kept only when the seller saves the form.

- `GET catalog/seller/food-facts/label-read`: `{available, reason: off|paused|null, resetZone}`.
  Available only while the Market's `food-entry-label-photo` method is on, the AI emergency stop is
  off, `ai-capability-catalog-label-read` is on, and the gateway answers on for the seller.
- `POST catalog/seller/food-facts/label-read` `{data}` (base64 JPEG, PNG or WebP, at most 4 MiB,
  at least 400 px; photo body parser, seller cookie and CSRF only): `{contains, mayContain,
  ingredients, basis, nutrition: {energy, protein, fatTotal, fatSaturated, carbohydrate, sugars,
  sodium}, servingSize, promptVersion}`. Codes are the Market's `food-contains` options in their
  order; an allergen is never in both lists; every nutrient is null without a basis. No diet and
  no "statement complete" is ever read.
- Refusals: `food-label.read-off` 409 (enter by hand), `food-label.paused` 409 (spend cap),
  `food-label.limit-reached` 429 (`details.resetZone`), `request.throttled` 429, `file.*`
  413/415/422 (`file.busy` 503), `food-label.unreadable` / `food-label.nothing-read` 422,
  `food-label.failed` 503. Rule `catalog.own-product.edit`; acting-as refused.
- The photo is decoded and written again as a JPEG of at most 2048 px (no metadata reaches the
  model). Counters `label-read.account.minute` (6), `label-read.seller.day` (40),
  `label-read.market.day` (1,000).
- Seller panel (DA3 part 5b): "Read from label photo…" on the Food facts card, offered only while
  the GET above says `available`. The browser shrinks the photo to a JPEG of at most 2048 px, the
  relay passes the photo-sized body on this one route, the dialog shows what was read, and only
  "Use these values" puts it on the form. Allergen lists are replaced only when the label named an
  allergen; ingredients, basis with the panel, and serving size are filled when read; diet ticks and
  "Allergen statement complete" never. Each filled allergen and field shows "Read from label" until
  the seller changes it (Hassan SHOULD-4). Nothing is saved until the form is saved.
- Deferred: FE-20261220-label-read-evaluation-set, FE-20261220-label-read-admin,
  FE-20261220-label-read-mismatch, FE-20261222-label-read-camera-capture,
  FE-20261222-food-barcode-seller-button.

## Food barcode lookup (diet and allergen plan 8b, DA2 part 5, 2026-12-20)

A seller types or scans the GTIN of a food pack; the server asks Open Food Facts (data under the
Open Database Licence) and turns the record into a draft of the Food facts card. No AI. Nothing is
stored; the seller panel puts each value into the form marked as from the barcode database, shows
the source (name, licence, link to the record) and keeps a value only when the seller saves the
form. Off until the licence is cleared (`FOOD_ENTRY_BARCODE_CLEARED`, FE-20261219-food-entry-barcode-licence)
and while the stack has no `FOOD_BARCODE_USER_AGENT`.

- `GET catalog/seller/food-facts/barcode`: `{available, resetZone}`.
- `POST catalog/seller/food-facts/barcode` `{gtin}` (8, 12, 13 or 14 digits, GS1 check digit):
  the label read's draft fields plus `unmatchedAllergens` (tags such as "nuts" that name no single
  allergen of the Market; the seller chooses those by hand) and `source: {name, licence, url}`.
- Refusals: `food-barcode.off` 409, `food-barcode.not-found` 404, `food-barcode.limit-reached` 429
  (`details.resetZone`), `request.throttled` 429, `food-barcode.failed` 503, `validation.failed` 400.
  Rule `catalog.own-product.edit`; acting-as refused.
- Only the GTIN and the stack's User-Agent leave the platform: fixed host
  `https://world.openfoodfacts.org`, API v3, `product_type=food`, the seven read fields only,
  5 s timeout, answer at most 256 KiB, no redirect followed. Allergen tags map to platform codes by a
  fixed table; labels (vegan, halal, gluten-free) are never read.
- Counters `barcode.account.minute` (4), `barcode.seller.minute` (4), `barcode.seller.day` (100),
  `barcode.market.minute` (6: the database allows 15 product reads a minute from one address, and
  two fixed windows can meet). A stack hosting several Markets needs a stack-wide counter first.
- Deferred: FE-20261220-barcode-lookup-cache.

## Public food vocabulary (diet and allergen plan, DA5, 2026-12-19)

- **Read.** `GET /catalog/food-vocabulary?locale=` (use case `catalog.public-food-vocabulary`, rule
  `anonymous`, `no-store`) answers the Market's legal allergen list and declared diets from the
  published options of `food-contains` and `food-diet`, in the Market's order, each named in the
  asked locale (else the default locale, else English, else the code); the `tree-nuts` group cut
  to the members the Market lists; and the computed diet codes, which the buyer site names itself.
- **A translated name never stands alone** (30 December 2026, ADR-0068 decision 5): it carries the
  default-locale name behind it, "شیر / Milk" (`buyerName`, `food-vocabulary.ts`), because a wrong
  allergen word can hurt somebody and nobody waits for a human translator. It holds for every
  translation, also a reviewed one, so no lost flag can leave it out. This use case is the only
  way these words reach a buyer (product page, search filters, preferences, cart, assistant);
  product specifications skip the Food facts attributes. The product forms of the
  two panels read the labels themselves and do the same (`withOriginalFoodNames`, `packages/ui`):
  a person ticks an allergen from the words on the pack.
  Shown alone, on purpose: the disabled "Seller form preview" of a feature set, where nobody picks
  anything, and the editor and export of the attribute, which show one label per language. The
  group "tree nuts", the computed diets and the allergen words of the admin's category preset are
  texts of the site and the panel, translated under Languages, not labels of these attributes.
- **Fail safe.** Only codes in shared-kernel `food-facts.ts` and only active, not merged options
  are answered, so an option added by hand never reaches a buyer's profile. A Market without
  published food attributes answers empty lists; a failed unit is 503
  `catalog.food-vocabulary-unavailable`.
- **Users.** The storefront "Food preferences" page (customers, DA5 PR 2) and the buyer
  allergen filter and cart warning (DA4).

## Buyer food facts (diet and allergen plan section 9, DA4, 2026-12-20)

- **Read.** `GET /catalog/food-facts?offerIds=a,b` (use case `catalog.public-food-facts`, rule
  `anonymous`, `no-store`, 1 to 50 ids, each once) answers `{ shown: false }` while the Market's
  "Show diet and allergen data to buyers" switch (`foodDataSettings.buyerDisplay`) is off or cannot
  be read, and reads nothing else. On: `offers` holds each published Offer's `dietFacts` (same
  query, same fail-closed rules: restrictive facts always, permissive ones after review, the shop
  level only when handled on site) with its product id; `products` holds, once per product, the
  label panel of its published revision (`domain/food-panel.ts`: basis, serving size, the rows per
  100 g or 100 mL, the ingredients as printed), or nothing when it has no row and no ingredients.
  A row without a basis is no panel row.
- **Not in Specifications.** The Food facts attributes never become product page specification
  rows (`buildPublishedSpecifications`), also through a merge: a plain row would show them while
  the switch is off and show diet labels before review.
- **Users.** The product page's Food and nutrition section and Nutrition facts panel, the buy box
  match line and the cart allergy warning (storefront, DA4).
  The storefront compares the facts with the buyer's own food preferences only in the browser
  (the cart reads the facts through its public `/api/food-facts` route, 50 Offers a read); the
  preferences never reach catalog. Not yet: the warning in the cart drawer, and a vocabulary cache
  per locale (future enhancements register).
- **Not yet.** Servings per package (variant net quantity ÷ serving size, `servingsPerPackage`)
  and the reviewed label photo are not answered yet (future enhancements register).

## Category allergen presets (diet and allergen plan, DA3 part 5b, 2026-12-22)

A starting point, never a statement. An admin marks allergens Contains or May contain on a
platform category (`GET/PUT catalog/admin/categories/:id/allergen-preset`, keys
`catalog.category-tree.view` and `.edit`, no acting-as; PUT replaces both lists, two empty lists
clear it; an archived category is refused). The nearest category in the chain (itself, then its
parents) that holds any rows gives its preset whole. A seller's Food facts card asks
`GET catalog/seller/food-facts/category-presets?categoryIds=a,b` (key `catalog.own-product.edit`,
at most 10 ids) and shows "Use as starting point". Pressing it sets only the two allergen lists
(it says so when it replaces ones already there); diet ticks and "Allergen statement complete" are
never filled, and "None" is never written. Nothing is saved until the seller saves the product.
Codes the Market no longer offers are left out of both views. No product revision or category
version changes.

## Category tax rule (tax section PR 1.3, ADR-0073 decisions 8 and 10, 2026-12-25)

- What a new product in a category starts with: a tax category code of the Market, "seller must choose", or the parent's value. The nearest category up the chain with its own choice wins (like the allergen preset, not the age rule); no choice anywhere is "not set" and means the seller must choose. `catalog` knows codes, never a rate. A code the Market no longer offers reads as "seller must choose".
- It is a starting value. No product, revision or order changes when a rule changes; the page only counts the published products (by primary category) that carry another tax. The product form, both imports and the product review read it (PR 1.4, next section).
- Keys: read `catalog.category-tree.view`, change `catalog.category-tax.manage` (protected). Refused in an acting-as session.
- A change is a draft, a code, then the change. `POST .../tax-rule/drafts` stores the choice and reason (30 minutes, own account; a new one replaces the older one of that category and kind) and answers a `subject` (`<draft id>:<tree version>`); the code (action `catalog.category-tax.change`) is given for that subject; `POST .../tax-rule {draftId}` spends it inside the unit. Every rule change raises the tree version, so any change of the tree or of a rule voids every open draft and code.
- "Use parent category" keeps the row with choice `parent`, so versions never go back. `category_tax_rule_revisions` is insert-only and holds the reason; the audit entry says only that one was given, with the version that leads to the revision.
- Moving a category so that a live category in it inherits another tax is refused with `category.tax-changes` until the move brings a draft of `POST .../move/tax-draft` and its code. The impact read shows the effect. A merge that would do the same, for a subcategory or for the merged category itself (its value against the target's), is always refused: give the categories fitting choices first. "Not set" and "seller must choose" count as equal.
- ADR-0073 decision 10.3 reading (Ali, 2026-12-25): the audit row may give a tax category code by reference, as category id plus rule version, only while that version is an insert-only revision holding the code, written in the same unit; version 0 means never set. A later protected tax change without such a revision holds its values in the audit row. Accepted limit: the revision is outside the audit hash chain.
- Undoing a move (Admin Inbox > System requests) never changes inherited tax: a decision carries no code, so it answers `not-permitted`, in `check` and again under the tree lock. The admin moves the category back on its page, with a draft and a code, and then closes the request.
- Panel: `category-tax-rule.tsx` on the Product rules tab, `category-tax-history.tsx`, and the tax part of `restructure-dialog.tsx`. Pictures: `apps/admin/test/category-tax-shots`.
- No starting values are seeded. A proposal waits for the owner and the tax adviser: FE-20261225-category-tax-starting-values.
- Tax section PR 1.1: while "Second admin required" is on, a change of the rule, and a move that changes inherited
  tax, are refused with `tax.second-admin-no-step`. `GET catalog/admin/category-tax/readiness` counts the live
  categories with no rule of their own or from a parent (key `catalog.category-tree.view`); "Seller must choose"
  is a rule.

## Product tax from the category (tax section PR 1.4, ADR-0073 decision 8, 2026-12-25)

- Starting value: `GET .../options` and the product reads give each category its value in force (`taxCategoryCode`; null = the seller must choose). While a product was never published, the form follows the main category as long as the field is empty or still holds the old category's value; a value somebody chose stays. A published product is never changed by the form.
- Reason: a tax category other than the category's needs a reason of 10 to 500 characters (`taxReason` in the draft; `domain/product-tax.ts`), refused at submit with the issue path `taxReason`. No reason is asked when the category gives nothing, or when a published product keeps the tax category and main category it already has.
- Stored on the revision: the author's reason and what the category gave at submit (`tax_reason`, `tax_default_choice`, `tax_default_code`). A null choice means "not recorded" (older revisions), shown as such; nothing is backfilled. A stored reason goes away when an import row or an admin's category move changes the choice it explained.
- Imports (seller and platform): a blank tax cell takes the category's value; it is the row error `tax-category.required` when the category says "seller must choose". Another value needs the "Tax reason" column. The result names every row that took the category's value. No row falls back to the Market's first tax category any more.
- Review: the page shows the category's value now, the value at submit and the author's reason. When the revision's tax differs from the value now, approving needs the reviewer's reason (`review.tax-reason-required`; stored on the decision as `tax_reason`), and bulk approval leaves the product out (skipped with `review.tax-reason-required`). The panel sends the category's value the reviewer read (`taxDefaultSeen`); another value by then is `conflict.stale`. A changed main category is a category change for the review, also when only the order of the categories changed. This holds for every waiting revision that differs, also one whose tax did not change, unless an admin already accepted that difference (next section).
- The text of a reason is never in an event, the audit log or a log line. A tax change stays a sensitive change.
- Release order: migration, then every API node, then the panels. An older API node refuses the draft key `taxReason`.
- Pictures: `apps/admin/test/product-form-shots` and `apps/seller/test/product-form-shots` (`ONLY=admin-tax`, `ONLY=seller-tax`), `apps/admin/test/version-review-shots` (`ONLY=tax`).

## Products whose tax differs from their category (tax section PR 1.5, ADR-0073 decision 8, 2026-12-26)

- The filter `tax=differs` of the Products list shows the published products (paused too) whose tax category is not the one their main category gives now and that no admin accepted; `tax=accepted` shows the accepted ones. Nothing is stored on a product: the values in force are resolved in memory (`infrastructure/tax-defaults.read.ts`) and become conditions over the published revision's primary category, so a changed rule, a moved category or a published version shows at once. A category that gives nothing ("not set", "seller must choose") never makes a difference. Measured on 20,000 products and 200 categories: about 100 ms for a page with its counts.
- The same filter works in the export, "Select all", saved filters and the link `/catalog/products?tax=differs`. Two optional columns, "Tax category" and "Tax check"; no default column.
- An accepted difference (`catalog.product_tax_acceptances`) stores the product, its version, the two tax category codes and the reason, and covers exactly that pair of codes. When the product or the category gets another value the product is back in the list; when both return to the accepted pair the acceptance applies again. A product has at most one open acceptance; an older one is ended, never changed or deleted. An admin whose read is older than another admin's decision gets `conflict.retry`, nothing is overwritten. Acceptances are opened in the order of the product ids, so of two admins who accept the same products at once the second waits for the first instead of deadlocking with it. An acceptance of a tax category the Market no longer offers does not count: the product is in `differs` and cannot be accepted (`tax.not-offered`), only corrected. The main category itself is not part of an acceptance: a product moved to another category that gives the same value stays accepted.
- `POST catalog/admin/product-tax-differences/accept` and `.../reopen` take at most 200 products (key `catalog.product.approve`, no acting-as session, no two-step code). An acceptance names the pair the admin saw; a product that shows another one by then is skipped (`tax.changed`). So "Select all matching" cannot be accepted, only ticked rows.
- Approving a version with a reason (PR 1.4) stores the same acceptance (source `review`) with the category's value it was accepted against. A later version of that product asks for no reason, and may be approved in bulk, as long as it keeps the published name, tax category and main category and the category still gives the accepted value.
- "Move its products" can still publish a product that differs without a reason; it is then in the `differs` list. Differences from before this change are not accepted by a migration: they are the first list to go through.
- Audit: `catalog.product.tax-difference-accepted` and `-reopened`, per product, without the text of the reason. An acceptance made by an approval is on the version's decision, not a second audit entry.
- `GET catalog/admin/product-tax-differences/readiness` gives the number for the readiness list of Tax settings (key `catalog.product.view`).
- Release order: migration, every API node, then the admin panel.
- Correcting a product's tax from the list: the next section.

## Correct the tax of sellers' products (tax section PR 1.6, ADR-0073 decisions 8 and 10.1, 2026-12-26)

- `POST catalog/admin/product-tax-corrections` prepares a batch, `POST .../:id/confirm` gives it to the worker, `GET .../:id` says how far it is, `GET .../options` lists the tax categories. Key `catalog.tax-category.override` (protected; the Platform Administrator has it, no default role does, and only a Platform Administrator can put it in a custom role), no acting-as session, and refused while the Market requires a second admin (`tax.second-admin-no-step`). One product or up to 200 ticked ones, never "Select all matching"; the same path for both.
- The target is the tax category each product's main category gives (`category`) or one of the Market's for all (`tax-category`). The batch stores per product the version and tax category the admin saw and what it gets. Left out, with a count by why: a Mondapac product, a product that is not published, one that has the value already, one whose category gives none. When none is left nothing is stored.
- The two-step code covers `<batch id>:<version>:<digest>`; the digest is over the reason and every line, and is worked out again from the stored rows when the batch is confirmed. A prepared batch can be confirmed for 30 minutes, once, by the admin who prepared it. Preparing the next one removes that admin's earlier draft and the drafts older than 30 minutes.
- The worker job `catalog.run-product-tax-corrections` (every 5 seconds) takes the oldest batch under a lease and corrects each product in a unit of its own, in product id order: product row, revision, seller's draft, acceptance, tags, event, audit. It publishes a revision of kind `tax-override`: the published content with only the tax category changed, by the admin who confirmed. A product published again since is skipped (`product.changed`); a unit that fails leaves nothing behind, the others go on, and it is tried again in the next turns, two minutes apart; at the fifth failed turn the product is `failed`. The worker works out the digest again before it publishes: a batch that is not what was confirmed publishes nothing (its products are `failed`, log `digest-mismatch`). A runner that stops loses its lease and the next one goes on from the products still waiting.
- The seller's draft takes the new tax category only when it still held the replaced one (its tax reason is dropped). A version waiting for review stays waiting and cannot be approved any more (`revision.base-changed`): the seller submits it again. The mail and the admin's summary say so.
- A corrected product that then differs from its category gets an accepted difference (source `correction`, the batch's reason), only when the category still gives what the admin saw. Otherwise the product shows in the `differs` list.
- Placed orders keep their tax. The new category counts from the next cart or checkout calculation.
- Each seller gets one mail per batch (`catalog.tax-correction`), after the products are handled: at most 50 products by name, the rest as a number, never the reason or an admin. A failed send is tried again after 5, 10, 20 and 40 minutes and then given up (`notice_failed_at`). The seller also gets the usual notice that the changes of the product are published; an own notice is FE-20261226-tax-correction-seller-notice.
- The history of the product shows the two tax categories and the reason in both panels; the seller sees "Mondapac team", never the admin's name.
- Audit: `catalog.product-tax-correction.confirmed` (count, batch version, session and time of the code) and one `catalog.product.tax-category-overridden` per product (the two revision ids, the batch, who asked), never the reason.
- Release order: migration, every API and worker node, then the panels.

## Picked related products (related products phase 5, 2026-12-22)

An admin hand-picks up to 12 related products for a PLATFORM product's page, in order
(`GET/PUT catalog/admin/platform-products/:id/related-products`, key
`catalog.platform-product.edit`, no acting-as; PUT replaces the whole list, an empty list clears
it). A product new to the list must be a published product of the Market, of either scope; one
already in it may stay after it stops being published (the card marks it "not shown", the buyer
row skips it). A discarded, matched or retired product's list cannot change. Stored in
`catalog.product_links` (migration `20261222165000_catalog_product_links`), apart from the computed
`ordering.product_pairs`. The storefront reads it through `CatalogFacade.pickedProducts` (an
`anonymous` / `system` pair, ids only: published, not paused links of a published, not paused
product), the showcase source `picked`. Audit `catalog.product.links-changed` (counts only).
No product match (merge) use case exists yet; moving links to the surviving product is
FE-20261222-related-products-picked-follow-match.

## Category page and editor (22 Dec 2026, phase 1 PR 1; design `design/admin/category-editor/category-editor-fa.html` v5)

- `/catalog/categories/[id]` is the full editor page (`apps/admin/src/categories/category-page.tsx`), in the pattern of the brand page: title, status, "Shown to buyers" toggle (saves at once; turning it off asks and says how many subcategories go with it, turning it on is direct), View on site, Add subcategory and a More menu. The pane beside the tree keeps its toolbar until phase 2 and links to the page.
- More menu: Move to another parent…, Move its products…, Merge into another category…, Change URL name…, and Archive… or Discard… (never both; Discard only for a hidden category with no products and no subcategories). No permission means the item is not listed; a temporary blocker means it is listed, off, with the reason under it. Until the API gives exact reasons (PR 4) only reasons the panel knows are shown: the API's denial, no direct products, has subcategories. See `category-more.ts`.
- Details tab: one Save bar for the words (languages, short description, keywords, "List in the site menu", search engines). The image and the header toggle save at once and read the category again, keeping the typed text, the tab and the language, so the next Save names the new version.
- Leave guard: `useUnsavedChangesGuard` (packages/ui) now returns `confirm(run)` besides `dialog`; the page uses it for a tab change, a menu action and the Change… button, links stay covered by the click listener. The URL name dialog asks before closing with a typed name.
- Future items: FE-20261222-category-editor-bulk-work (bulk work and a table view), FE-20261222-category-editor-scheduled-visibility.

## Category editor API (category editor design sections 5 and 6, PR 4, 2026-12-22)

- `GET catalog/admin/categories/:id` answers each action as `{ allowed, denial?, details? }`, with
  the exact reason: a missing key first (`access.permission-missing`, `details.missing` names the
  keys; "Move its products…" needs `catalog.product.approve` beside restructure), then an acting-as
  session, then the code the write itself answers (`category.not-editable` for merged or archived,
  `category.depth-exceeded` with `max`, `category.already-hidden`, `category.not-hidden`,
  `category.parent-hidden` with `parentId`, `category.required-locale-missing` with `locales`,
  `category.reorder-edge` for an only child, `category.has-subcategories` with `count`,
  `category.no-products`, `category.move-in-progress`, `category.not-discardable` with `because`).
  New keys: `platform-category.create-child` and `platform-category.discard`. A hidden category is
  edited, moved and shown like the writes allow (it was wrongly `category.not-active` before).
  The page-level map of the tree read gives `details.missing` too.
- `GET .../:id/impact` adds `blockers: [{ code, details? }]` for an archive, and for a move or merge
  with `targetId`: the first refusal of the checks the change runs before its unit (the plan and
  certification's `assertCategoriesRetirable`), e.g. `category.referenced-by-policy` with
  `typeCodes`. An unreadable check is the blocker `category.check-unavailable` (fail closed).
  Only a holder of `catalog.category-tree.restructure` gets `blockers` (a viewer sees the counts
  only). Not bound by the 10 s of the counts. Advisory: the change checks again.
- `POST .../:id/reorder` takes `{ index }` (0-based among live siblings) instead of `direction`:
  the siblings in between shift by one, reusing their own positions (no other row moves); each
  moved category gets a `reordered` revision. At most 100 shifted siblings
  (`category.cascade-too-large`). Its review keeps `{ order, positions }` of the shifted part, and
  a reject puts that order back while every id still holds the position the change gave it.
- The admin products list, export, bulk selector and saved filters take
  `includeSubcategories=true` with `categoryId`: the category, everything under it (any depth and
  status) and the categories merged into those. Default stays exact.

## Category editor tree page (category editor design section 3, PR 3, 2026-12-22)

- The Categories tree page keeps title and buttons on one row: "Import and export" (Export CSV, Export XLSX, Import; the three-dot button under 1024 px, holders of the import key) and Add category. They are placed in the page header's slot (`PAGE_ACTIONS_ID`, now exported by `@mondapac/ui`).
- The pane beside the tree is `CategorySummary`: no tabs and no field, so nothing can be lost. Edit category opens `/catalog/categories/:id`; Add subcategory, the Shown to buyers toggle (saves at once; Hide asks first) and the More menu use the same dialogs and rules as the category page. The old pane (`CategoryDetails`, `CategoryToolbar`, the Edit details dialog) is gone; the Details form lives on the page.
- "To finish" lists a missing name in a required language, no image, no attribute set, and links to the page tab. Archived and merged categories list nothing.
- Move up and Move down are in the row menu (picked row and the row under the pointer; not for merged or archived rows). A reviewed Market asks for a note, as before.
- `?c=<id>` opens the branches above the category and scrolls its row into view; an unknown id says so and drops `?c`. The tree keeps its search, filters and open branches in `sessionStorage` (`mp-categories-tree-view`), and the category page's back link is `/catalog/categories?c=<id>`, so the way back restores branch, search and row.
- More menu reasons come from the API's exact denial codes (`category.depth-exceeded` with `max`, `category.has-subcategories` with `count`, `category.no-products`, `category.move-in-progress`, `category.not-discardable`); an unknown code gets no line.
- Review fixes of phase 1: a read-only text field has the subtle background (like the text area), "Use own" wording in both tabs, and Move its products shows how many products sit directly in the category.

## Category editor drag (category editor design sections 3 and 6, PR 5, 2026-12-22)

- Drag in the Categories tree changes the order among siblings only, never the parent (a parent change goes through the Move dialog). A handle on the picked row, the row under the pointer, and on every row for a coarse pointer (phone); it is not a tab stop. The drop sends `POST .../:id/reorder {index}` where `index` is the place of the row it was dropped on among live siblings (`dropIndex` in `restructure-model.ts`). The keyboard has Alt + Up / Down on a row (one step, `{direction}`) and the row menu's Move up / Move down. No drag while a search or filter lists part of a level.
- A reviewed Market asks for a note on a drop and on Undo, as for any reorder. Undo sends `{index}` of the place the category came from; it is offered next to the status line until another write or until the tree version moves on (another admin changed the tree). An undone move is not undone again.
- `GET /catalog/admin/categories` (the tree) now returns `maxDepth` (the Market's deepest level). The Move and Merge dialogs list the current parent, targets that would pass `maxDepth`, and targets that would put products on level 1 or 2 as off, with the reason; the API still checks them. A move shows the path before and after; a merge names both categories in its title and button; impact `blockers` are shown before the reason is written and keep the button off.
- A dialog with text typed into it (Move, Merge, Archive, Add category, the note dialogs) asks "Discard what you wrote?" before closing (`close-guard.tsx`). After a move or merge the status line links to the result (Open Steaks, Open Beef cuts).
- Future item: FE-20261222-category-drag-live-preview.
- Future items from the PR 2054 reviews: FE-20261222-category-drag-real-browser-test, FE-20261222-category-undo-and-merge-polish.

## Country names in the panels (PR 2087, 2026-12-22)

- Country names and their order in the admin and seller panels are data in `packages/ui/src/data/countries.ts` (`COUNTRY_OPTIONS`, `countryName`), never `Intl.DisplayNames`: Node and the browsers name some countries differently, so a page made on the server failed to hydrate. The lint rule `country-names-are-data` keeps it so.
- Future items: FE-20261222-panel-language-names-data, FE-20261222-country-list-followups.

## Product tags in search (panel-site links PR 7, 2026-12-24)

- Search finds a product by the names and synonyms of its tags (`topics`). `offerSearchFacts` answers
  them as `topicWords`: every language, names first, only tags on the published revision that are
  `active`. `publishedOfferIds` takes `topicId`: the published Offers of the products whose published
  revision has the tag. Both are `system` only; no public answer carries tag words.
- `topic.edit` raises `catalog.topic-changed.v1` (the id only) in its unit when a name, a synonym or
  the status changed. A new tag raises nothing (no product has it), nor does a new group or intro.
  Tags have no merge.
- The certification rules are untouched: a tag is never an input to a claim, and names and synonyms
  still refuse claim words.
- The intro and the address of a tag are shown nowhere on the buyer site; the admin help texts say
  so. The tag page is register item `FE-20261224-product-tag-page`. Index details:
  `docs/modules/search/search.md`, "Product tags".

## Variant type display on the product page (panel to site links PR 6, 2026-12-24)

- The settings of Catalogue > Variants > Variant types (display style, option order, swatch colours) reach the buyer. `publishedProduct` gives `variantTypes` (`PublishedVariantType`): the axes the published Variants use, in the feature set's order, each with its name, `displayStyle` and the used options ALREADY in the setting's order (`orderOptions`, the function the admin page previews with; the whole option list is ordered, then cut). No stored settings means the defaults (buttons, manual order). Empty for a product with one published Variant. `swatch` is null for every style but `swatches`.
- `GET search/product-detail/:productId` answers the same list as `variantTypes`, cut to the options of the Variants on sale, and each unit has `axes: {typeCode, optionCode}[]`. When the options do not name every sold Variant exactly once, the list is empty and the page keeps the picker of labels.
- The page rule is in docs/modules/storefront/storefront.md, "Variant choice of the product page". The one help sentence for sellers (`sellerHelp`) stays in the panel.
- The names are in the buyer's language since 30 Dec 2026 (`publishedProduct(…, locale, attributeLocale)`). A Variant label is frozen at submission, so a revision older than a language has none in it: the label is then built from the option labels of today, but only when the same build in the default language gives exactly the stored label. A label a seller typed stays as typed (`variantLabelIn`).
- Future item: FE-20261224-variant-structured-data-axes.

## Active Offers per seller in bulk (seller map PR 3, 2026-12-25)

- `CatalogSellerOffersFacade.activeOfferCounts(context, sellerIds)` (token `CATALOG_SELLER_OFFERS_FACADE`), up to 5,000 ids: the number of listed Offers of each seller, 0 for none. A seller has one open Offer per product, so it is also the number of products on sale. Rule `sellers.seller.view`; contract only, no HTTP route. For the admin seller map, composed in `dashboard`.
- Listed is catalog's own state: published without an off-sale cause. Stock, price, culture, switched-off Variants and whether the seller may sell now are not read; the caller joins the seller's status.
- One grouped count. Measured with 500,000 Offers of 5,000 sellers: about 0.15 s for all of them, 10 ms for 100, so no new index.
- Future item: FE-20261225-active-offer-count-switched-off-variants.

## Product drafts before approval (ADR-0071 decision 2; seller sign-up PR 3.1b, 2026-12-25)

- **Who.** A seller whose application waits for a decision, when `SellersFacade.draftingEligibility`
  answers `drafting`. Catalog asks through its own port, `SellerDraftingReader`; it never reads the
  seller's state. `sellingEligibility` does not change, and an eligible seller is never asked.
- **What it opens.** `own-product-create`, `own-product-save-draft`, `own-product-image-upload`,
  `own-product-image-delete` and `own-product-delete`. Their gate rule is now
  `whenSellerNotApproved: 'allow'` and the use case itself refuses with `seller.not-eligible` (403), so a
  waiting seller with the switch off reads that code instead of the gate's `access.seller-not-approved`.
  The category picker offers the categories of the activities the seller **asked for**; a submit still
  checks the approved ones. Submit, Offer edits, own brand, Add sizes, proposals, the AI writer and label
  reader, background removal, studio choice and import stay `deny`.
- **The cap.** `catalog.maxProductsBeforeApproval` (Market configuration; missing means none). The create
  counts the seller's products that are not discarded or withdrawn, in its own unit, under the lock
  `catalog.lock-seller-products` (advisory class 1714, per Market and seller). At the cap the answer is
  `product.before-approval-limit` (409, `max`). An eligible seller takes no lock and has no cap.
- **Delete.** `DELETE catalog/seller/products/:productId` (design 4.1, `own-product.delete`) is new for every
  seller. Only a product never submitted: in one unit it becomes `discarded`, its draft content is deleted, its
  Offer is `deleted` and frees its SKU and its variant SKUs; its photos go with their files after the unit.
  Anything else is `product.not-a-draft` (409). `SaveWorkingCopy` now locks the product's row at the version
  it read before it writes the draft, so a save that lost to a delete is `conflict.stale` and brings nothing back.
- **Photos.** A drafting seller's photo keeps its private master but gets no studio job. That job also finds the
  quality flags and the copied-photo hint, so a seller's submit queues the ordinary upload job for every photo
  of the revision that has a master and never had a job (`UncheckedPhotoQueue`), in the submit unit.
- **The panel's signal.** `GET catalog/seller/products/options` answers `beforeApproval`
  (`products`, `maxProducts`) while the seller may draft, else null. `/products`, `/products/new` and `/products/:id` open for
  a waiting seller only then. Nothing links to them yet: that is the waiting page (PR 3.2).
- **Nothing is public.** A draft has no revision, so the site, search, feeds and the review queue, which
  read published or pending revisions, never see it. One admin number does: the impact of retiring an
  attribute counts every working copy, also these, because the change would touch them.
- **The copied-photo hint** never names a draft: its photos are left out as the possible original, whoever owns
  it, because a waiting seller's draft is private. The hint is written once, when a photo is checked:
  FE-20261226-copied-photo-hint-after-draft.
- **Future items.** FE-20261225-platform-discard-keeps-draft-content, FE-20261225-offer-delete-frees-variant-skus.
- **Its price (PR 3.1c)** belongs to `pricing` (docs/design/domain/pricing.md 2.4): the regular price of an
  Offer never published, read and set through `GET .../prices` and `PUT .../regular-price`. The panel opens
  `/offers/:id/prices` from the Status card of the draft. The purge of
  an abandoned application deletes these price series too (PR 0.6b). Its review flag reaches the post-publication
  list when the Offer is published, and its days on a draft never count for a was-price (`onSaleSpans`).
- **After a rejection** the drafts stay readable and cannot be changed or deleted until the purge.
- **The purge (PR 0.6b).** `catalog.purge-seller-drafts` listens to `sellers.seller-file-purged.v1`, asks `sellers` for the lasting mark and discards every draft
  of the seller as `own-product.delete` does, each in its own unit, with its photos; a product discarded before loses
  what was left of its content. It never touches a product that was submitted. `sellerDraftWork` (system only) tells
  the purge when the seller last worked on a product and whether anything is beyond a draft. The rows of discarded
  products and deleted Offers stay, but their SKU and condition text are overwritten and the Offer history is
  deleted, under the mark `catalog.purged_sellers` (data design 10.1).
- **Tests.** `test/db/catalog-own-product-drafts.db-spec.ts` (cap under concurrency, delete) and "product
  drafts" in `test/db/sellers-store-profile-http.db-spec.ts` (every state of the seller over HTTP).

## Offer edits, checks after publication and diet reviews in the dashboard's work queue (dashboard added cards PR 1, 2026-12-25)

`CatalogWorkQueueFacade` has three more counts, all `catalog.product.view` and platform admins only:
`offerChanges` (pending edits of live Offers), `offerPostReviews` (open checks after publication)
and `dietReviews` (open diet reviews). Each counts what its list's open rows are. Definitions:
dashboard notes.

## When a seller first had a product on sale (seller sign-up PR 4.2, 2026-12-26)

`sellersFirstOnSale` on the catalog facade (rule `system`, at most 200 ids) answers the first time an Offer of each seller was
published. Used only by reporting's sign-up funnel. It also reads
deleted Offers, which no index by seller covers; the index waits for volume (`FE-20261226-sellers-first-on-sale-index`).

## A seller closed for buying still prepares products (ADR-0073 decision 3.2; tax section PR 0.6, 2026-12-26)

`SellersSellerEligibilityReader` reads `approved` of `sellingEligibility`: the seller's product pages, imports and the review of
its products and Offers go on while its GST status closes it for buying. Whether a buyer sees or buys an Offer is `eligible`, which
`search` and `cart` ask themselves, and checkout asks `cart` for its lines.

## The own-brand mark is stored (2026-12-30)

`PUT catalog/seller/products/:id/own-brand` answered 200, but `PrismaProductRepository.save` left `own_brand` out of its
update, so the mark was lost and every `POST catalog/seller/brands` was refused with `brand.own-brand-required`. `save` now
writes it. The unit and HTTP tests used in-memory repositories; the round trip on PostgreSQL, up to the check that lets the
seller propose, is in `test/db/catalog-products.db-spec.ts`. A field the aggregate can change belongs in `save` and in that file.
