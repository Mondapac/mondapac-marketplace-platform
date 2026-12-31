# Search: product search (speed mode, Phase 6 package 2)

PostgreSQL full-text search only (ADR-0004 decision 1); Elasticsearch needs a new ADR.

- **Read model:** `search.offer_documents`, one row per sellable (published and listed) Offer per
  Market: offer, product and seller ids, name and short text of the product's published revision in
  the Market's default locale, platform category ids, `search_vector`, `indexed_at`. The vector is
  built by a trigger from name (weight A) and short text (B) with the row's `text_search_config`; a
  GIN index serves the text query, another the category filter. No certification claim is indexed or
  returned: badges come from `evaluateClaim` only (CERT rules); results carry ids, text and categories.
- **Market settings:** `search.textSearchConfig` in `config/markets/<CODE>.json` (AU `english`, the ZZ
  fixture `simple`; a closed list of built-in configurations; absent = `simple`). The locale is the
  Market's `defaultLocale`; an Offer with no text in it is not indexed. Never a default Market.
- **Freshness:** subscriptions to `catalog.offer-published`, `offer-deleted`, `offer-moved` and
  `product-revision-published` call `search.sync-offer-documents` (system). It re-reads catalog through
  `CatalogIndexFacade` (`offerSearchFacts`, `publishedOfferIds`; system only) and upserts or deletes, so
  repeated and out-of-order deliveries converge (no inbox needed). The job `search.rebuild-index` runs
  at worker start and every six hours: it backfills all published Offers and deletes documents it did
  not touch. Run it after changing `textSearchConfig`. A start run that fails, or whose lock
  transaction cannot start, runs again after 15 s, then 30 s and so on (the scheduler). A sync writes at
  most 40 documents and 40 store rows per unit (`WRITE_BATCH`): 200 documents in one unit ran past its 5 s in a worker that is busy, as at its start.
- **Suspended sellers (seller operations P-D):** a sync also asks the may-sell contract, so an Offer
  whose seller may not sell gets no document (a rebuild keeps it out too). `identity.seller-access-
suspended` and `-reinstated` sync every Offer of that seller (its documents plus catalog's
  `publishedOfferIds` with `sellerId`). A failed may-sell read is `sellers.unavailable` for the
  system actor, so the sync throws and is retried rather than dropping sellers who may sell. Reads
  still check may-sell on every request.
- **Query:** `GET /search/products?q=&category=&page=&pageSize=` (anonymous, Market from `x-market-id`
  like other storefront routes, rate-limit class `public-search` per origin (since the 1a
  follow-ups; it was `default` before), `no-store`). `q` 2 to 100
  characters in web-search syntax (`websearch_to_tsquery`, ranked by `ts_rank`, ties by Offer id, so
  pages are stable); no `q` with `category` browses by name; `category` covers its live
  subcategories: search reads catalog's live category tree (`CATALOG_INDEX_FACADE.categoryTree`, an
  `anonymous` / `system` pair, the caller's context) and filters on the category and every category under it
  (at most 1000, array overlap `&&`), so a top-level page lists its subcategories' products without
  indexing ancestors; a tree that cannot be read is `search.unavailable`; a category the live tree
  does not hold filters on itself alone. The same holds for a store's list and the two shelves; `pageSize` 1 to 48 (24), `page` 1 to 100;
  unknown parameters are 400. Answer: `{ items, page, pageSize, hasMore }`; `hasMore` is true only when the next result is visible, so hidden matches never show through it.
- **Visibility:** each page is re-checked against catalog (`offerSellUnits`: published and listed) and
  sellers (`sellingEligibility`, the may-sell contract). A failed check is 503 `search.unavailable`,
  never an unchecked list. A page can hold fewer than `pageSize` items, and `hasMore` can be false while a later page still has items.
- **SQL:** the two statements are on the ADR-0030 list (`search.offer-search`, `search.offer-browse`),
  (text, text in one category, browse), all values bound; ADR-0030 was amended for
  `websearch_to_tsquery`, `ts_rank`, `@@`, `@>`, `&&` (2026-10-23), `regconfig`, each in one exact
  shape.
- **Known gaps:** sellers has no separate "show publicly" read, so may-sell is the test. An off-sale
  cause that raises no event (for example a suspended tag) is hidden at query time and repaired by the
  next rebuild. A write racing a delete can briefly resurrect a document; the query-time check hides it.
  A deep, mostly hidden result set can return short pages. Variants, price, stock, ratings and
  certification badges are not part of this package.
- **Follow-ups (Hassan, PR #478, Low):** cache the category tree per Market for a short time in
  `FacadeCategorySubtree` (every category request reads it now); have database-designer EXPLAIN a
  root-category browse at scale and consider a `(market_id, name, offer_id)` index; move the tree
  read from `CATALOG_ASSISTANT_FACADE` to a non-AI catalog facade before any AI gating lands on it.
- **Hassan L-3 (done):** the route has its own per-origin rate-limit class, `public-search` (see
  "Search 1a follow-ups" below). The cap on the number of OR terms in `q` is done (8,
  `validation.failed` `q` / `too-many-terms`).

## Storefront shelves (storefront reads package, 18 Oct 2026)

- **Routes:** `GET /search/bestsellers?category=&limit=` and `GET /search/specials?category=&limit=`
  (anonymous, `@RoutePopulation('customer')`, default rate-limit class, `no-store`). `limit` 1 to 24
  (storefront's `MAX_SHELF_PRODUCTS`, default 12); `category` is a platform category id; unknown
  parameters are 400. `GET /search/specials` also takes `page` (1 to 100, lazy-load phase 4): page N
  reads the next `limit` candidates after the earlier pages (pricing `offset`, one more to see if
  any follow) and answers `hasMore`; a page can hold fewer than `limit` when some are not shown.
  Without `page` the shelf is the first 24 as before (no `hasMore`).
- **Personal shelves (personalization 1d-1):** `GET /search/for-you?limit=` and `GET
/engagement/recommendations/recently-viewed?limit=` (limit 1 to 24, default 12; no other query
  field; `no-store`; customer route population, session read; never set a cookie). The shopper is the
  signed-in customer or the engagement guest cookie, read through `ENGAGEMENT_FACADE.recentViews`
  (empty under `Sec-GPC: 1`, with the switch off, or for a guest without `Engagement-Consent:
granted`). "For you": the Market's best sellers in the categories the shopper viewed (and of the
  products they viewed), without any category certification marks (`certifiedCategoryIds`), then the
  rest of the best sellers, then the browse fill, each Offer once; with no views it is the plain best
  sellers. "Recently viewed": the viewed products sellable now, newest view first, one Offer each,
  certification not a filter. Every Offer is re-checked like best sellers; a failed ordering source,
  check or views read of "recently viewed" is `search.unavailable` (503); a failed views read of "for
  you" falls back to the plain best sellers. Four use cases (`search.list-for-you`,
  `search.list-recently-viewed`: `own-resources`; the `-guest` pair: `anonymous`, in
  `http-reachable-anonymous-system.json`). Items carry `primaryImage` like the other shelves.
- **Bought together (personalization 1d-2):** `GET /search/bought-together?offer=<uuid>&limit=` (limit 1
  to 24, default 12; `offer` required; no other query field, a bad uuid or limit is 400; `no-store`
  on every answer; customer route population, no session read). Use case `search.list-bought-together`
  (`anonymous`, in `http-reachable-anonymous-system.json`). Ordering's
  `OrderingRankingFacade.boughtTogether` answers Offer ids (most distinct buyers first, ties by Offer id)
  from `ordering.offer_pairs`, which the nightly job `ordering.rebuild-offer-pairs` (`system`, per
  hosted Market) rebuilds in one transaction: pairs that at least 3 distinct buyer accounts bought together
  (one paid order each, confirmed in the last 90 days, counted by confirmation time like the best
  sellers; the job reads the account id in memory only, every order has an account so none is
  skipped, and the table keeps no account; the `orders` column holds the distinct-buyer count), both directions stored, no count
  leaves ordering. Search drops the asked Offer, keeps the indexed ones in rank order, re-checks each
  with catalog and sellers, and does not fill a short shelf; a failed source or check is
  `search.unavailable` (503). The same item shape as the other shelves.
- **Bought together per product (related products phase 1 PR 4):** ordering's
  `OrderingRankingFacade.productsBoughtTogether({ productId, limit })` (rule anonymous, limit 1 to
  `MAX_PRODUCTS_BOUGHT_TOGETHER` = 24; a malformed product id or limit is `validation.failed`) answers
  product ids, most distinct buyers first, ties by product id; an unknown product or one without pairs
  answers `[]`, and the asked product is never in the answer. It reads `ordering.product_pairs`, which
  the nightly job `ordering.rebuild-product-pairs` (`system`, per hosted Market, also soon after the
  worker starts) rebuilds: the paid orders of the last 90 days are read as the sales ranking reads them
  (`paidOrders`: plain `order_id IN` reads, lines of cancelled seller orders left out), each line's
  Offer is mapped to its product through catalog's `offerSellUnits` (system rule; each Offer asked
  once per run, a deleted Offer still answers, an unknown one is skipped), and pairs are counted per
  PRODUCT, so the buyers of all sellers of a product add up (Mojtaba's finding: summing Offer pairs
  after the threshold loses them). A pair needs at least 3 distinct buyer accounts (one paid order
  each; CHECK, never lower); an order with more than 20 distinct products is skipped; a buyer tied to a
  seller's team (identity's `customerAccountsTiedToStaff`) is not counted for that seller's lines, one
  tied to staff for none; if identity or catalog fails the run fails and the old table stays. Both
  directions are stored, each product keeps its top 24 partners; the table keeps a buyer count for the
  CHECK, which never leaves ordering, and no account. Measured on 600k paid orders (450k in the 90
  days, 3 lines each, 20k Offers): about 34 s per run, almost all of it the order and line reads; the
  read is one primary-key range, under 0.1 ms in PostgreSQL. The search source `bought-together` (PR 3)
  picks one sellable Offer per product. `ordering.offer_pairs` and `GET search/bought-together` stay
  unchanged.
- **Sales ranking (showcases phase 1, ranked lists):** `OrderingRankingFacade.salesRankedOffers`
  (use case `ordering.sales-ranked-offers`, rule anonymous, not over HTTP) pages one period (`24h`, `7d`
  or `30d`) of `ordering.offer_sales_ranks` in rank order: `{ period, afterRank, limit }` (afterRank 0 to
  5000, limit 1 to 1000) answers `{ offerIds, nextAfterRank }`, ids only. The job
  `ordering.rebuild-offer-sales-ranks` (`system`, every 15 minutes per hosted Market, also soon after the
  worker starts) replaces the Market's ranking in one transaction: Offers ranked by the distinct buyer
  accounts of their paid orders in the period (confirmed up to the run's now, by confirmation time; lines
  of a cancelled seller order do not count), at least 3 buyers, ties by counted lines then Offer id, at
  most 5000 per period; an Offer that did not sell is never ranked. A customer account that shares its
  sign-in address with a member of the seller's team (any membership state) is not counted for that
  seller's Offers, one that shares it with an admin account for none (identity's
  `customerAccountsTiedToStaff`, rule `system`, account and seller ids only; if it fails the run fails and
  the old ranking stays). The job holds buyer ids in memory only; the table keeps a buyer count for its
  CHECK and support, which never leaves ordering. No public request counts orders. A sale shows in the
  ranking up to 15 minutes late. A refunded order still counts unless its seller order was cancelled. The
  tie is by sign-in address only: a seller who buys from three accounts on other addresses is still
  ranked (stronger ties are FE-20261222-sales-rank-stronger-self-purchase-ties). One run per job and Market
  at a time (the scheduler's advisory lock); two overlapping runs would collide on the unique key and the
  later one fails, leaving the earlier ranking. The table is rewritten about 96 times a day (some
  thousands of rows), so its dead rows are left to autovacuum; the counter refuses a run past 4 million
  (Offer, buyer) entries (a few hundred MB at worst; about 100 MB measured at 150k paid orders). Measured on 150k paid
  orders in 30 days (600k in all, 3 lines each): about 15 s per run, about 5 s of it in PostgreSQL, the
  read under 1 ms in PostgreSQL. The showcases search route (phase 1 PR 3) filters categories over
  every kept rank.
- **Best sellers:** ordering's `OrderingRankingFacade.bestSellingOffers` (rule anonymous) ranks Offers
  by order lines on orders confirmed in the last 30 days (ids only, no count leaves ordering); search
  takes the top 100, keeps the indexed ones (in the category when asked) in rank order, and fills a
  short shelf from browse order (the category's `search.offer-browse`, else the Market by name).
- **Specials:** pricing's `PricingSpecialsFacade.specialsInForce` (rule anonymous) answers the (Offer,
  Variant) keys whose effective price is a special at its Clock's now, newest first, with the regular
  price in force; an Offer appears once. Items add `variantId`, `price`, `regularPrice` (Money as
  `{ amount: string, currency }`), `taxInclusive` and `specialEndsAt`. Never Cost.
- **Was price:** `regularPrice` is a reference price shown struck through, so it is sent only when it
  is above the special, in its currency, and promotions' was-price rule allows it
  (`PromotionsFacade.wasPricesEligible`, rule anonymous, called with the request's context; the
  unit sold at that price, and not on sale, on enough days of the window; both numbers are the rule
  `was-price` on Settings > Rules, AU starts with 28 of 90). Otherwise it is
  `null` and the special is shown on its own. Promotions off, unavailable or failing is `null` too
  (fail closed), never 503; a refusal other than "promotions off" or a fault is logged
  (`search.was-price-check-failed`, codes only). Search never applies the rule itself (port
  `WasPriceCheck`). A page asks once for all its items (at most 200, `MAX_WAS_ASKS`): promotions
  reads its rule once, pricing's days of the whole list in one query, and the past sales with one
  query for each seller whose unit sold long enough.
  `GET /search/specials` stays in the `public-search` rate-limit class. The same answer reaches
  the buyer assistant's specials cards.
- **Sale price (marketing PR 2.5, 2026-12-24):** a seller's sale is promotions' answer
  (`SalePrices` port over `promotions.salePrices`), read per request for the units an answer is priced
  from, in one question per list. It is an extra field, `price` stays pricing's: `sale` = `{ from,
varies, was, endsAt }` on search items, best sellers, specials and showcase items, and
  `{ price, endsAt }` plus `regularPrice` on each unit of the product page. `from` is the lowest price
  now over the units of the card; null when a unit without a sale is still the cheapest. `was` (and a
  unit's `regularPrice`) is sent only when that price was the lowest before the sale and promotions'
  was-price rule allows it: one question for the page, 1.5 s in all (`application/sale-facts.ts`).
  A failed or late read is no sale, never a failed page. Offers of a product page and the "cheapest"
  order and price filter of a showcase follow the price now; the price filter and order of search
  follow the index, which holds pricing's price (FE-20261224-search-sale-price-filter-and-sort). The
  assistant's cards tell the same sale price. The site puts the sale in place of the price and gives
  the cart pricing's price (`cartPrice`), so the cart takes the sale off as a discount.
- **Visibility:** the same re-check as the search route (catalog published and listed, seller may
  sell); a failed source or check is 503 `search.unavailable`. No badge, no stock filter (as search).
- **Product page:** `GET /search/product-detail/:productId` (anonymous, `no-store`, `language` optional)
  composes the buyer product page. The product's indexed Offers (first 20 by id) are re-checked as
  above; catalog's `publishedProduct` (rule anonymous) gives the published name, texts, categories
  and published Variants in the Market default locale; pricing's `effectivePrices`, inventory's
  `availability` and sellers' `sellerSummaries` give each priced sell unit its buyer price (Money, the
  Market currency only, never Cost), its public stock state (`status` and `onlyLeft`, never the exact
  count) and the seller's public store name and minimum order. Units without a price and Offers
  without a priced unit are left out, Offers come lowest unit price first (ties by Offer id), and at
  most 200 (Offer, Variant) keys are asked. 404 `search.product-not-found` when nothing is left; a
  failed source or check is 503 `search.unavailable`. Adds `images` (at most 8 public photos in the published revision's order: `imageId`, `width`, `height`, `alt`). Adds `variantImages` (for each sold Variant that picked photos: `variantId` and `imageIds`, the picks that are public photos of the product now, main photo first; a Variant not listed shows the product's photos; variants V4). Adds `variantTypes` (how the buyer chooses between the sold Variants: `code`, `name`, `displayStyle`, `options` with `code`, `label` and `swatch`, already in display order; empty when there is nothing to choose or the options do not tell the Variants apart) and `axes` (`typeCode`, `optionCode`) on each unit. Each Offer adds `badges` (certification badges: `typeCode`, `typeName`, `basis`, `sellerClaim`, `issuerName`, `validUntilLocalDate`, `verifiedWithIssuer`), read in one call of catalog's `offerBadges` for the Offers on the page (rule anonymous, at most 20). Search decides nothing: catalog asks certification's `evaluateClaims` live in the request and copies the badge of the decision (see `catalog.offer-badges` in docs/design/domain/catalog.md, 9.1 "Offer badges"). Badges fail closed and the page does not: a badge source that fails gives `badges: []` on every Offer and a 200. No attribute or tag yet.
- **Attributes in the buyer's language (30 Dec 2026):** `language` on `search/product-detail/:id` and on
  `search/products` (a language code such as `fa`; a malformed or repeated one is 400). On the
  product page it names the specifications, units, Variant types, options and Variant labels; on the
  listing, the filters and their options. Each falls back to the Market default language by itself. The
  product's own name and texts stay in the default language, because the page address is made of the
  name (`attributeLocale` of catalog's `publishedProduct`). Codes, filter values and results never
  depend on it. The site sends it only for a language that is not the default, so the API must be
  released before the site. Open: FE-20261230-cart-variant-label-language,
  FE-20261230-food-filter-titles-language.
- **Photos:** each item of `search/products`, `bestsellers` and `specials` has `primaryImage` (the same
  `{imageId, width, height, alt}` or `null`). The refs come from catalog's `publishedProductImages`
  (rule anonymous, published revision only, taken-down photos skipped), read for the shown items only;
  `alt` is the product name; `width` and `height` are the largest rendition's pixel size (the ratio
  holds for all sizes). A photo source that fails gives no photo, never an error (photos are not a
  check). The storefront builds the URL from the ids and `STOREFRONT_IMAGE_ORIGIN`; the bytes come
  from catalog's public photo route (catalog design 10.6).
- **Store list:** `GET /search/products?store=<slug>` (3 to 50 characters, a-z, 0-9, single hyphens;
  not with `q`; may combine with `category`) lists one store's Offers by name through
  `PrismaShelfDocumentsReader.browseBySeller` (Prisma, no new raw statement). sellers' facade
  `publishedStoreSellerId` resolves the address under the published-store rules; an unknown, retired
  or not-selling store is an empty page (`hasMore` false), a failed lookup is 503. Every Offer is
  re-checked like any other result. Unknown query parameters stay 400.
- **Known gaps:** the Market-wide fill reads `offer_documents` ordered by name without an index on
  `(market_id, name)`; add one if the read model grows large.

## Rating boost and Top rated (reviews package 5, 1 Nov 2026)

- **Switch:** `search.ratingBoost.enabled` in the Market file, off by default (AU); the reviews
  switch must also be active. Off: nothing in search changes, `sort=top-rated` answers 400
  `validation.failed` (`sort`/`unavailable`), and the sync clears the copy.
- **What it does:** the relevance of a text search is multiplied by a stored factor of the product
  (`boost_ppm`, 900000 to 1100000, so at most 10 %; the Market's `weightBps` is capped at
  1000 by the config schema and by a table CHECK). The factor comes from the Bayesian average of the
  stars (`priorCount` and `priorMeanTimes100` in the Market file), computed in TypeScript
  (`domain/rating-boost.ts`). A product with no ratings has the prior mean and the neutral factor. The distance from the prior mean is scaled by the room to the nearest end of the scale on
  that side, so the best possible product gets the full boost and the worst the full penalty in every
  Market (john, 1 Nov 2026, PR #627 review M-3).
- **Top rated:** `GET /search/products?sort=top-rated` orders by the stored Bayesian average (products without ratings sit at the prior mean), then by
  Offer id; needs `q` or `category`, and is refused with `store` or `brand`.
- **Copy of the totals:** `search.product_ratings` (written only by the job `search.sync-ratings`, hourly
  and at worker start) holds the star totals read through reviews' public facade
  `productRatingTotals` (rule system, paged by product id). Search never reads reviews' tables. A
  source that fails keeps the old copy.
- **Not built:** a rating shown in the result cards (storefront follow-up); no personalization.

## Attribute filters (attributes A7, 4 Nov 2026)

What a buyer can narrow a list by, and how the index keeps it.

- **Index.** Each `search.offer_documents` row also holds `search_text` (the searchable attribute
  values: brand with its aliases, country of origin, English option labels; weight C in the
  vector, below name and short text) and `facet_codes` (`attribute=value`: option codes with
  merges followed, `true` for a yes switch, `brand=<slug>`, `country-of-origin=<iso, lower case>`).
  Measure values sit in `search.offer_document_numbers`. Catalog supplies them through the index
  facade (`attributes` in the facts); search never reads catalog tables.
- **Filters of a list.** Catalog's anonymous `CatalogFiltersFacade` returns the category's filters
  (its own after its ancestors', each kept while active, allowed as a filter and of a filterable
  type) or the global Brand and Country of origin filters. Search counts the values in its own index.
- **URL.** `filter=<attribute>:<code>[,<code>]` (repeatable; `true` for a switch) and
  `range=<attribute>:<min>..<max>`. Values of one attribute are OR-ed, attributes are AND-ed. At most 8
  choice filters, 3 ranges, 50 values each. A filter with a store or brand list is refused. An
  attribute that is not a filter is ignored; a merged option code is read as its target.
  A filtered URL is `noindex` with the canonical of the category (storefront follow-up).
- **Counts.** Per product, ignoring the attribute's own filter; values with no product are hidden
  except a picked one. Counting reads at most 20,000 rows; above that the page says
  `countsComplete: false` and shows no counts. Range bounds come from the whole scope; if the number read is cut at the same cap, the page is also `countsComplete: false` and shows no bounds. Counts come from the index and do not run the query-time visibility check, so they can briefly include an Offer that just became unsellable.
- **Raw SQL.** Three new statements (ADR-0030 amendment of 4 Nov 2026: `&&` with a `text[]` parameter).
- **Reindex.** `search.reindex-attributes` (every 5 minutes and at start) asks catalog for a stamp
  (definitions' published revisions, brands, aliases). When it differs from the last full run it
  re-reads every published Offer page by page and writes progress to `search.reindex_state`
  (`status`, `offers_done`, `cursor_offer_id`); a failed run resumes after its cursor. The six-hourly
  rebuild still deletes stale documents. There is no admin screen for the progress yet.
- **Not in this package.** The storefront web screens, the measure type (waits for A3), and the
  conversion of the Country of origin attribute to an ISO choice (the indexer already maps a
  select code or free text to an ISO code; the seed and Convert tool wait for A3).

## Variant filters, price on the matching variant, GTIN search (variants V8, 7 Nov 2026)

Plan section 12, decision تن۱۰: the result is the product, once; a variant filter, the price filter
and the card price read only the variants that are in stock.

- **Index.** `search.offer_variant_documents`: one row per published variant of a sellable Offer
  (axis facets as `attribute=<option code>`, merges followed; GTIN as 14 digits; `in_stock` from
  inventory's public status, `in-stock` or `low`; the buyer price from pricing, both price columns
  null when none is in force). Replaced as a set with the document and deleted with it. Catalog's
  index facade gives the variants (`variants` in the facts, published registry state only) and adds
  their labels to `search_text`, so "rice 10kg" finds the 10 kg label. Stock and price come from the
  inventory and pricing facades (system use cases); the exact stock count is never stored.
- **Events.** `inventory.availability-changed.v1` and `pricing.effective-price-changed.v1` re-sync
  that Offer (the payload names it; stock and price are re-read). A variant added or retired comes
  with a revision publish. The six-hourly rebuild repairs a lost delivery.
- **Matching.** A product matches when its own facets satisfy every choice group and no price is
  asked (product attributes keep the A7 behaviour, stock not asked), or when one of its in-stock,
  priced variants satisfies every group together with the product's facets, at a price within
  `price=<min>..<max>` (minor units). Two axes must be held by the same variant. A variant axis is a
  filter of a category the same way as any attribute (the category filter settings of A7).
- **Counts.** Products, never variants: the facet read returns one row per document (its own
  facets, only when no price is asked) and one per in-stock, priced variant within the price, with
  the variant's axis values beside the document's.
- **Result.** Each item has `variantId` (the first matching variant by the owner's order when a
  variant filter or the price narrowed the list, else null: the product page shows its default)
  and `price: { from, varies }` (the lowest price of the matching variants, of all in-stock ones
  when nothing narrowed; null when none). The storefront links to `/p/{productId}?v={variantId}`.
- **GTIN.** A `q` that is exactly a GTIN-8, 12, 13 or 14 with a valid check digit is looked up
  first: when a visible document has a variant with it, the page has `exactMatch` and the storefront
  goes straight to that variant (even out of stock: the page shows it disabled); otherwise the text
  is searched as usual.
- **Raw SQL.** `search.offer-filtered` and `search.offer-facet-rows` read the new table (an
  `EXISTS` and a `UNION ALL` arm, `$1`-bound like every relation); the GTIN lookup and the hits'
  sell units are Prisma reads.
- **Waits for V5 (#688).** The seller's Selling switch: a variant switched off must leave the index.
  Added to the catalog facts when #688 is on main.

## Sellers and categories in search (search 1a, 11 Nov 2026)

Option B, package 1a (`handoffs/search-option-b.md`): stores and category names are found through the
index, the answer carries counts, and the use cases talk to a port.

- **Port.** `OfferSearchIndex` (`application/ports/offer-search-index.ts`) joins the ranked search, the
  attribute-filter reads, the scope counts and the store query. `PostgresOfferSearchIndex` (ADR-0004) is
  the only adapter; a dedicated engine would replace it there, with no change to the use cases or to
  apps/web. No engine code in this package.
- **Names in the text.** `search_text` (weight C, below name and short text) now also holds the seller's
  public store name (sellers' `publishedStoreSlugs` and `sellerSummaries`: an approved revision, a held
  address, may sell now) and the names of the product's categories at every level (catalog's public
  tree), before the attribute words, within the column's 2000 characters (`domain/index-names.ts`). No
  migration for this. Refresh: `catalog.platform-category-changed` and `-moved` re-sync the documents
  that name the category or one under it (`search.sync-offer-documents` with `categoryId`);
  `identity.seller-access-approved` re-syncs the seller's Offers (with the existing suspended and
  reinstated events); the six-hourly rebuild repairs the rest. A store name changed by a later revision
  has no event of its own yet (sellers publishes none): the rebuild repairs it. A failed read of the
  directory or the tree throws, so the delivery is retried.
- **Category keywords (panel-site links PR 5, 24 Dec 2026).** After the names, `search_text` holds the search
  keywords the admin set on the product's categories (published revision, every language, the Market's
  default first): the product's own categories, then their parents, each keyword once, none of a category
  the live tree does not show. Names and keywords share the first 700 characters
  (`MAX_NAME_WORDS_CHARS`): a name is never pushed out by a keyword, a keyword that does not fit is left
  out whole, and the attribute words come last in the rest of the 2000. They come from
  `CatalogIndexFacade.categoryKeywords` (`catalog.category-keywords`, rule `system`: keywords are in no
  public answer). A save of the keywords alone raises `catalog.platform-category-changed`, so the
  documents follow at once; Offers indexed before this release follow at the rebuild (worker start, then
  every six hours). No migration.
- **Product tags (panel-site links PR 7, 24 Dec 2026).** After the category keywords, `search_text` holds the
  names and synonyms of the product's tags (`topics` in catalog), every language: all names before the
  synonyms, the Market's default language first. Only tags on the PUBLISHED revision that are `active`
  now: a suggested, unapproved or archived tag finds nothing. They share the 700 characters with the names
  and keywords; the keywords leave them up to 240 (`MIN_TOPIC_WORDS_CHARS`), so a category's long keyword
  list never makes a product unfindable by its own tag. They come in the Offer facts
  (`OfferSearchFacts.topicWords`), internal only: no public answer carries them. An edit that changes a
  name, a synonym or the status raises `catalog.topic-changed.v1`; `search.index-changed-topic` re-syncs
  the published Offers of the products with the tag, 200 at a time (`publishedOfferIds` with `topicId`),
  and after 1,000 asks for the full reindex (at most five minutes later). Offers indexed before this
  release follow at the rebuild (worker start, then every six hours). No migration. The tag page
  `/t/<slug>` is not built (register `FE-20261224-product-tag-page`).
- **Store search.** `GET /search/stores?q=&page=&pageSize=` (anonymous, `no-store`, same `q` rules,
  `pageSize` 1 to 48 (24), `page` 1 to 100, unknown parameters 400). Answer `{ items: [{ slug, name,
productCount }], page, pageSize, hasMore }`. Read model `search.store_documents` (migration
  `20261111030000_search_store_documents`): one row per public store that has an indexed Offer, name
  vector (weight A) built by a trigger, address unique per Market. It is written by the sync that
  writes its Offers, in small units of their own when there are many (a seller with a public store is upserted; a seller met in the batch with none is
  removed) and the rebuild deletes rows it did not touch. The query (`search.store-search`) needs an
  indexed Offer, ranks by `ts_rank`, ties by seller id. The page is re-checked with sellers
  (`publishedStoreSlugs`): the live name and address are shown and a store that is not public now is
  dropped; `hasMore` is true only when the next store is visible; a failed check is 503
  `search.unavailable`. `productCount` is the store's indexed Offers (one per product), not re-checked
  one by one.
- **Counts on `GET /search/products`.** A text search or a category list (not a store's or a brand's list,
  not an exact GTIN hit) adds `counts: { total, totalIsCapped, categories, storeCount }`: products
  (never Offers) in the scope, the categories right below the asked one (the top level without one;
  a deeper product rolls up into the line below the asked category) with product counts, most first,
  at most 12, and the stores that have a product in it. The scope is the text and category before
  attribute filters and price; it is read from the index (`search.offer-scope-rows`, at most 20,000
  Offers; over that `totalIsCapped` is true and `total` is a floor) without the query-time visibility
  check, like the facet counts. A category tree that cannot be read leaves `counts` null, not the list.
- **Suggest (search 1b).** `GET /search/suggest?q=` (anonymous, Market from the request, `no-store`, rate-limit
  class `default`, only `q` is accepted: any other parameter is 400 `validation.failed`). `q` is
  NFC-normalised, trimmed and lower-cased. The 2-character rule counts letters and digits only (not
  punctuation, white space or zero-width characters): fewer answers 200 with empty lists and `total` 0
  and makes no index call; over 100 characters, a control character or more than 8 words is 400. Answer
  `{ products, stores, total, totalIsCapped }`: `products` (at most 5, one per product) hold
  `{ productId, name, sellerName, categoryName, image }` (`image` is the search's photo shape or null;
  never a price or any certification text), `stores` (at most 3) hold `{ storeSlug, name,
productCount }`. `total` is the number of products in the scope from the index without the
  query-time check (`search.offer-suggest-scope-rows`, one row per product), capped at 1000
  (`totalIsCapped` true: `total` is then 1000, a floor); the search's own count has the 20,000-Offer cap.
  Matching: every word must match the Offer text (name, store name, category names, attribute words),
  the last word as a prefix (`to_tsquery` with `:*`) when it has at least 2 letters or digits, else as a
  whole lexeme. Words are letters, digits and combining marks (`domain/suggest-query.ts`), so the text
  is never an operator. Order, per product's best Offer: tier 0 the name starts with the query
  (literally, or it has every word and starts with the first word), tier 1 the name has every word
  (stems, punctuation and word order do not matter: "tomatoes" finds "Tomato", "green tea" finds
  "Tea, green") or contains the text, tier 2 seller or category only; then `ts_rank`, name, product id.
  The name test is the index vector at weight A (`word:A`), so no migration and no new function. The
  candidates are one Offer per product (`DISTINCT ON`), up to 15; if that Offer is hidden by the
  re-check, the product is not shown even if another seller's Offer of it is visible (a trade-off of the
  cheap query). No `pg_trgm` (1c adds typo tolerance).
  Stores: a store shows when its name matches or one of its indexed Offers matches (so a query that
  matches a product's text shows the store that sells it); the match is read from the index, ordered like
  the products by the store name (up to 6 candidates, 3 shown), and only then re-checked with sellers.
  Re-check, every call: `PublicVisibility` (catalog published and listed, seller may sell) on every Offer
  candidate, `StoreDirectory` for the live store name and address (a product whose seller has no public
  store now is dropped, as is a store that is not public); a check that fails is 503
  `search.unavailable`. What is live is the visibility, the store name and address and the photo; the
  product name, the product order and the counts come from the index (cached, up to 30 s old).
  `categoryName` is the category whose name has a typed word, else the deepest one in a stable order;
  photos and category names are decoration (a failing source leaves them out).
  Cache: `SuggestCache` port, in-process adapter (`infrastructure/in-memory-suggest-cache.ts`: 30 s,
  3000 entries, oldest evicted first), key `<market>|<canonical tsquery>` (punctuation and case
  variants share an entry), until a Redis client exists. It holds only what the index said (at most 15
  Offer candidates, the total, at most 6 store candidates with their Offer counts); a failed read is never
  cached. Statement timeout: read-only units open no transaction (ADR-0025), so a `SET LOCAL
statement_timeout` is not possible without a wider platform change; the login role's own
  `statement_timeout` (30 s at most) applies. The caps above bound the output, not the rows the
  statement ranks: a broad two-letter prefix still ranks and sorts every match (a follow-up with the own
  rate-limit class: a matched-row ceiling or a 3-character prefix, measured on production-size data). The route is in the
  `default` rate-limit class (its own `@RateLimit('default')` over the controller's `public-search`):
  it is called once per keystroke, so sharing the search's lower budget would throttle the search
  itself; an own suggest class is a follow-up. The route logs nothing of the query (the refusal line is the search's: code, Market,
  correlation id).
- **Raw SQL.** `search.offer-scope-rows` and `search.store-search` (ADR-0030 amendment of 11 Nov 2026);
  `search.offer-suggest`, `search.offer-suggest-scope-rows` and `search.store-suggest` with the
  `to_tsquery` function in the checker (ADR-0030 amendment, search 1b).
- **Hassan L-3.** The OR cap is in; the own rate-limit class came with the follow-ups below.
- **Not in this package.** apps/web wiring (it stops using the sample data in a frontend PR after this
  one), typo tolerance (1c), halal and price filters (1d).

## Search 1a follow-ups (11 Nov 2026, after #799)

- **Own rate-limit class (Hassan L-3).** `GET /search/products` and `GET /search/stores` are in the
  per-origin class `public-search` (`@RateLimit('public-search')` on `SearchController`), with its own
  counter and the Market's `requestLimits.publicSearchPerMinute` (AU 120, the ZZ fixture 90; the
  default stays 300). Both routes share the one counter per origin. Migration
  `20261111170000_platform_rate_limit_public_search_class` widens `rate_limit_counters_key_check`. The
  shelves, product detail and the other `search/*` routes stay in `default`: they do not count a scope.
- **Tests.** `test/search-stores.e2e.spec.ts` covers `GET /search/stores` over HTTP on both Market
  fixtures (AU and ZZ): anonymous, `no-store`, strict query string, refusals, the shared limit. The
  `SearchStores` use-case specs already ran on both fixtures.
- **Store rows: lock order and address hand-over (Mojtaba).** `upsertMany` writes the store rows in
  seller id order and the sync writes Offer documents in Offer id order, so two concurrent syncs lock
  rows in one order (a deadlock left is retried by the unit of work, `40P01`). When a concurrent sync
  commits a row first under a unique key (an address handed over to another seller, or the same
  seller's first row), the write fails `23505`; the repository throws `StoreRowConflictError`, the unit
  rolls back, and the sync reads that batch again from catalog and sellers and writes it again, at most
  three attempts, then throws so the delivery is retried.
- **Approval before the store is recorded (Mojtaba D4).** Identity's approval commits and raises
  `identity.seller-access-approved` before sellers records the public store name and address in its
  own unit, so the event can arrive first. The approval subscription now calls `SyncOfferDocuments`
  with `publicStoreRequired`: while sellers shows no public store for the seller, it throws and the
  delivery is retried (dead-lettered after about three hours; the rebuild still repairs).
- **Limit to watch (Hassan S1).** `public-search` covers every `GET /search/products` call, not only
  text: category, store and brand lists, home shelves and the sitemap build (about 105 calls, cached
  10 minutes). Many buyers behind one shared IPv4 address share the limit. Watch the
  `request.throttled` logs after launch and raise `publicSearchPerMinute` if needed.
- **Store name changes.** No event is needed today: after the onboarding approval (which raises
  `identity.seller-access-approved`, already consumed) nothing on `main` changes a public store name or
  address. The identity-change approval, the admin edit of an approved identity and the admin address
  change are designed (sellers design 7.4: `business-identity-change-approved`, `business-identity-edited`,
  `slug-changed`) but not built. The PR that builds them publishes those events and adds a search
  subscription in `names-index.subscriptions.ts`; until then the six-hourly rebuild stays the repair.

## Culture codes in the index (multi-culture package 3a, 12 Nov 2026)

- **Column.** `search.offer_documents.culture_codes` (`TEXT[]`, default empty, at most 200 codes,
  no null element). Migration `20261112150000_search_offer_culture_codes` adds the column, the
  CHECK `NOT VALID` then `VALIDATE` on its own, and the grant, with `lock_timeout` 5 s and
  `statement_timeout` 60 s; `20261112150100_search_offer_culture_codes_index` builds the GIN index
  `offer_documents_culture_codes_idx` `CONCURRENTLY`, alone in its file (its down is a lone
  `DROP INDEX CONCURRENTLY`). It holds the codes of the cultures the Offer is visible in, as
  catalog's `visibleCultureCodesForOffers` answers them (ADR-0047 decision 5), one facade call per
  sync batch of 200; an Offer catalog does not name gets an empty list. A failed answer throws, so
  the delivery is retried and the document is never written as "no culture". **Buyer reads do not
  filter on it yet** (package 3b, behind the switch). The query shapes are `@>` (Prisma `has`) and
  `&&` (`hasSome`, the 3b filter); both are served by the GIN index (EXPLAIN in the database spec),
  never `= ANY (column)`.
- **Re-index.** By seller: a seller culture status change and a seller certificate approved,
  expired or revoked. By Offer: a tag added, removed, suspended, restored or switched to another
  basis. By category subtree (keyset paged by Offer id, `offerIdsInCategories(market, ids, limit,
after)`): a culture's mark change, a merge (source and target) and an archive; past 5 pages
  (1000 Offers) the subtree is handed to the full reindex instead of being read on. The full
  resumable reindex is asked for (`search.request-offer-reindex`, one write that clears the done
  and target stamps of `search.reindex_state`; the five-minute job then re-reads every Offer, and a
  run already under way does not mark itself done) on a culture's status change, an issuer
  derecognised, a certification type deactivated and a handed-off subtree. Catalog's index stamp
  also covers each culture's code, status and required type and the culture mark rows, so the
  first fill of the column and a required-type change come from the stamp-driven reindex. Nothing
  throws because a scope is large. The mark rows enter the stamp as their count and latest
  `updated_at`, so a change is seen only when its `updated_at` is the Market's latest; two
  concurrent mark writes that commit out of time order, or a delete plus an insert at or below the
  latest `updated_at` between two stamp reads, can hide a change from the stamp (the direct
  subtree sync still runs). Deferred: FE-20261128-catalog-index-stamp-mark-rows-hash.
- **Ordering (security L2 of #848).** A document's `indexed_at` is the instant its sync began
  reading; a write or a delete from an earlier read never replaces a document from a later read
  (`UPDATE ... WHERE indexed_at <= $read`, else an insert that skips an existing row). Every change
  emits an event whose sync starts after it, so the last answer standing reflects the last change.

## System actor reads: category tree and store slugs (fix, 22 Nov 2026)

Search's event handlers (`search.sync-offer-documents`) and the rebuild (`search.rebuild-offer-index`)
run as the system actor, and the gate never lets the system actor pass an `anonymous` rule
(identity design 6.2 row 1). Two sources still called `anonymous` use cases there, so every
offer, price, tag and category event failed with `access.denied` and `search.offer_documents`
stayed empty on a real database:

- The category tree and subtree now read `CATALOG_INDEX_FACADE.categoryTree`, which picks
  `catalog.category-tree` for a request and its twin `catalog.category-tree-system` for the system
  actor (same read, same answer). The assistant's `CATALOG_ASSISTANT_FACADE` is unchanged: no AI
  tool runs as the system actor (R9).
- Sellers' `publishedStoreSlugs` picks `sellers.published-store-slugs` or its twin
  `sellers.published-store-slugs-system` by actor, like `sellerSummaries`.

`test/db/search-system-actor-sources.db-spec.ts` boots the real application (real gate, real use
cases, Postgres) and checks that both sources and an index sync pass the gate as the system actor
and as an anonymous buyer; the unit and e2e suites wire fakes for these ports, so they could not
see it. **After the deploy** the index fills from `search.rebuild-index`, which runs at worker
start and every six hours: restart the worker once (or run the job) so that Offers already
published are indexed.

## Zero-result notes (dashboards v2, phase 2)

`search.search-products`, when called by the storefront route (`GET /search/products` sets the
server-only input `noteZeroResult`; the buyer assistant's facade never does), notes a plain text
search (no category, store, brand, attribute filter or price) whose page 1 shows nothing and no next
page, after the read, in its own unit: `search.zero_result_queries (market_id, tenant_id,
bucket_start, query_key)`, primary key `(market_id, bucket_start, query_key)`, insert-once per UTC
quarter hour. The key is the text folded like engagement's search events (NFC, control characters
and white-space runs to one space, trimmed, lower case) and is not noted when it is under 2 or over
50 characters or holds an `@`, `://`, `www.` or five digits or more. No session, account, guest, IP
address or device is read or stored. A failed note is logged as `search.zero-result-not-noted`
(Market and correlation id only, never the text) and never changes the answer. Reporting's nightly
snapshot reads a Market day's texts through `SEARCH_REPORTING_FACADE.zeroResultTexts`
(`search.zero-result-texts`, rule `system`, at most 2,000, those noted in the most quarter hours
first). `search.purge-zero-result-queries` (job, every 6 hours) deletes notes older than 35 days, of
its own Market and tenant only, in batches of 10,000 rows per statement, each in its own unit (at
most 100 batches a run; the next run finishes a larger backlog). The
application role has SELECT, INSERT and DELETE, no UPDATE. The table CHECK refuses an `@`, `://` or
`www.` in the key and the length rule (the digit rule is the application's). Each process keeps a
best-effort recent-notes cache (at most 10,000 Market, tenant, quarter hour and text entries, least
recently used dropped first) and skips the database for a text it already noted in the same quarter
hour; a failed note is not cached. A text naming a person with four digits or fewer can be kept up
to 35 days here but reaches the dashboard only when ten distinct customers searched it on one day
(Hassan L1). See `docs/modules/reporting/notes.md`.

## Diet and allergen facets in the index (diet and allergen plan, DA2 part 3, 20 Dec 2026)

- **Source.** The sync reads catalog's `CatalogFacade.dietFacts` (system pair) for the Offers that
  get a document, through the port `OfferDietSource` (`FacadeOfferDietFacts`, calls of at most 200).
  What a buyer may see is catalog's rule: the restrictive facts at once, the permissive ones only
  when reviewed or needing no review, the shop-level "may contain" on Offers handled on site.
- **Facets.** `food-contains=<allergen>`, `food-may-contain=<allergen>`, `food-free-from=<allergen>`,
  `food-diet=<diet>` (declared and computed) and `food-statement=complete`. An Offer whose product
  holds no food facts carries none (never read as "free from anything").
- **Never raw.** catalog's `buildSearchAttributes` adds nothing for a Food facts attribute (no
  facet, no word, no number), whatever its display flags, and the sync drops any facet named like a
  Food facts attribute or a diet facet: a diet claim under review is never findable, by filter or
  by text (Hassan on PR 1991). A filter an admin had made on a raw Food facts attribute (for one,
  a `food-allergen-statement-complete` toggle) no longer matches: the food filters are the ones
  built on these facets (part 3b).
- **Limit.** The diet facets come first in `facet_codes`, so the limit of 100 never cuts an
  allergen (at most 23 allergen codes over three disjoint lists, 7 diets, 1 statement).
- **Fail closed.** A failed read (`catalog.unavailable`, for one when the sellers' shop-level list
  cannot be read), or an answer that leaves out an Offer that gets a document (catalog no longer
  read it as published: a race), throws, so the delivery is retried and no Offer is indexed
  without its allergens. "Not recorded" is an explicit `null` in the answer.
- **Freshness.** `catalog.diet-review-decided.v1` (published by `decideDietReview`, approve or reject,
  in the decision's unit) re-syncs every Offer of the product (`search.index-diet-review-decided`).
  So does `catalog.diet-review-reported.v1` (a buyer's report opened a review, DA2 part 4;
  `search.index-diet-review-reported`): the permissive facets leave until the admin decides.
  A seller's change of the allergens handled on site (`sellers.handled-allergens-changed.v1`)
  re-syncs the seller's indexed Offers (`search.index-handled-allergens-changed`). A revision
  publish already re-syncs them; the nightly rebuild repairs a lost delivery.
- **Handling.** A live Offer's handling change (by the seller, or an approved held change)
  raises `catalog.offer-handling-changed.v1`, and `search.index-handling-changed-offer` re-syncs that
  Offer: the shop level applies only to Offers handled on site.
- **Next (DA2 part 3b).** The filters on these facets, the "free from" coverage per category
  (`freeFromCoveragePercent`) and the buyer display switch `food-buyer-display`.

## Food filters (diet and allergen plan, DA2 part 3b, 20 Dec 2026)

- **Switch.** The filters show only while the Market's `food-buyer-display` is on
  (`SettingsFacade.foodDataSettings().buyerDisplay`, read through the port `FoodFilterSource`).
  A request that asks a food filter while it is off (or while the settings store answered its safe
  "off"), or while the words cannot be read, is `search.unavailable` (503): a food filter is never
  dropped quietly, so "free from milk" never widens to products with milk (Hassan on PR 1994). A
  plain listing goes on without the food filters.
- **Filters.** `food-diet` (Diet: the declared diets named by catalog's public food vocabulary,
  then the computed ones with their code as label) and `food-free-from` (Free from: the Market's
  allergen list in its order). Both are `choice` filters on the diet facets, so they match only
  facts catalog shows a buyer (reviewed, or needing no review). The filter names are English and
  the computed diets carry their code as label; the API docs tell a client to name them by code.
- **Free from coverage (decision P4).** "Free from" is offered only when at least
  `freeFromCoveragePercent` of the scope's products (counted once per product) have
  `food-statement=complete`. The scope is the text and category one: a picked range or price does
  not count (a second facet read without them, only then). A scope whose facet read was cut, or an
  empty one, cannot tell, so it is not offered. A
  picked value keeps it shown. Applying an asked value is always safe, so the filter narrows
  whatever the coverage.
- **Never raw.** A catalog filter on a raw Food facts attribute is left out of the listing's filters.
  A request that names any other food code as a filter or range (`food-contains`,
  `food-may-contain`, `food-statement` or a raw Food facts attribute) is refused with
  `validation.failed` (`filter`, `unsupported`), never ignored (Hassan on PR 1994).
- **Not here.** Allergen groups such as tree nuts as one Free from value (register
  `FE-20261220-food-free-from-allergen-groups`); the buyer's allergy check and the storefront
  wording (DA4).

## Showcases read (showcases phase 1 PR 3: product showcases in part 1, brand and category showcases and health in part 2, 22 Dec 2026)

Design: `design/storefront/showcases/showcases-design-fa.html` (v5, sections 3, 5, 7 and 8). The
buyer site asks for the showcases of one page at once; search builds each from the storefront's
live version.

- **Route:** `GET search/showcases?ids=<id,...>&category=<id>&product=<id>` (customer population, anonymous,
  `no-store`). Only `ids` (1 to 8 distinct ids, as many as a page may hold) and the page's category
  (for "this page" sources) are accepted, plus `product` (the product page's own product; the API leaves it out of every showcase of the page, an unknown or hidden one changes nothing; related products phase 0) and `language` (2 or 3 lowercase letters; showcases phase 2):
  any other parameter is `400`. With `language`, the admin's own title and subtitle (and the fallback
  source's own title while the fallback is shown) come in that language where its translation is
  Reviewed (languages' page texts under `showcase.<id>.`, one read for all asked showcases, never
  cached), else in English; an automatic title stays `null` and the site writes it from its texts. Rate class `public-showcases`
  (Market `requestLimits.publicShowcasesPerMinute`, AU 240 a minute, Redis counters). The answer lists
  the showcases that have something to show, in the asked order; an unknown, not-live, paused, ended or
  short showcase is simply absent (the same for all, so the answer does not tell them apart). The
  answer is `{ now, timeZone, showcases }`: `now` is the API clock (the site counts special timers
  from it, not the device's) and `timeZone` the Market's IANA zone (end dates are written in it).
- **Definitions:** storefront's `StorefrontFacade.liveShowcases` (use case
  `storefront.view-live-showcases`, anonymous, one read-only unit) answers only showcases that are live
  in their window now, with the live version's closed config, its items and the `stateCounter`. A
  failed read is `search.unavailable` (503). Each answer carries the showcase's presentation (title,
  subtitle, icon, "see all", layout, rows, colours, card size, card toggles, devices) so the buyer site
  needs no second read; custom colours come with the text colour the save check chose.
- **Sources:** `specials` (pricing's specials in force, up to 200), `bestsellers` (ordering's
  `salesRankedOffers` for the window, paged in rank order until 120 Offers pass the filters or the 5000
  ranks end; never filled with unsold Offers; rank numbers only on a `ranked-list` layout built from its
  own source), `new-arrivals` (the new `offer_documents.listed_at`, newest first), `top-rated` (the
  product rating table; empty while reviews are off), `category` (subtree optional), `brand` (catalog's
  `brandProductIdsById`, live products only), `seller`, `chosen` (admin order, filters ignored) and
  `page-context` (only with the page's category; none without it). Every candidate is re-checked with
  catalog and sellers (visibility) like the shelves; deleted or archived targets drop out on read.
  Candidate windows: `new-arrivals` reads the newest 240 documents of the Market, `top-rated` the best
  120 products, `category` and "this page" 240 documents of the subtree, `brand` and `seller` 240
  Offers; the filters (category, brand, seller, price, stock, specials) apply after, so a narrow
  filter over a wide source (for example new arrivals of one small category) may show fewer than the
  database holds. The reader of the index refuses a browse over `MAX_BROWSE_LIMIT`, which is made
  from these windows (until 31 Dec 2026 it refused more than a buyer's page of 49, so `category`,
  "this page" and `similar` were never shown); a text search stays at one page. The re-check asks
  catalog and sellers in calls of at most 200 Offers and 100 sellers.
- **Brand and category showcases:** content `brand` and `category` answer `tiles` (id, slug, name;
  a brand's `logoImageId` and `logoAlt`, the site builds the logo URL; a category's `imageUrl` or null
  for the site's built-in art) and empty `items`, `card: null`, never ranked and never a fallback:
  under the minimum the showcase is absent. Brands come from catalog's `showcaseBrands` (anonymous,
  with a `-system` twin): `chosen` in the admin's order, only active brands with a live product;
  `bestselling` counts each brand's products among the first 100 sales ranks of the window (one per
  product, re-checked like the products), most first, a tie by the best rank, never filled with
  unsold brands. Categories come from catalog's public category tree (`showcaseCategories`, names in
  the Market's locale, only categories with live products): `chosen` in the admin's order,
  `subcategories` of one category in the tree's order, `bestselling` by the same count over each
  product's categories. Brand cards take at most 24 ids, product brands 200 products.
- **Shape:** pins first, excluded products dropped, filters (category, brand, seller, price range,
  specials only, in stock only), one Offer per product, order (`source`, `ending-soonest`,
  `cheapest`, `newest`), a per-seller cap, then the showcase's count. Under its minimum the fallback
  source is built instead, with the fallback's own title, never ranked; if that is short too the
  showcase is absent. Card facts as on the shelves; a special shows its real end; the was price only
  when the was-price rule allows it and the card shows a was price or a discount badge; seller name,
  few-left and rating only when their card toggle is on.
- **Page de-duplication:** after the cache, in the asked order, a product already shown higher on the
  page is left out of a lower showcase, unless that would take it under its minimum. Ranked, chosen
  and pinned items are never removed.
- **Cache:** each built showcase is kept in memory per API process for 30 s under
  `showcaseId:versionId:stateCounter:page` (page only for "this page" sources), so a publish, pause or
  resume is a new key at once; never past the nearest special end or the showcase's end. A showcase
  whose source failed is left out and not cached. At most 2000 entries; answers that depend on the
  page's category (any id is accepted) live in their own part of at most 200, so made-up categories
  evict only those.
- **Admin preview:** `POST search/admin/showcase-preview` (permission `storefront.showcase.edit`, JSON
  only, closed body `content`, `config`, `chosen`, `pinned`, `excluded`, `category`) builds an unsaved
  draft with the same save checks, never cached; answers `{ from, showcase }`; brand and category
  content too (tiles).
- **Health ("Needs attention"):** job `search.check-showcase-health` every 15 minutes per hosted
  Market (runs at worker start), use case of the same name (rule `system`). It reads every live
  showcase (storefront `liveShowcasesToCheck`, at most 1000), builds each as a buyer would see it with
  no page, no cache and no card facts (photos, seller names, seals and was prices are buyer-only
  reads), four at a time, and reports to storefront `recordShowcaseHealth`: `source`, `fallback` or
  `hidden` with `too-few` or `source-unavailable`, and the count shown. A showcase whose own source is
  "this page" is not checked (no row; FE-20261222-showcase-health-page-context). The reads it reaches
  under the system actor are `-system` twins of the buyer use cases (storefront live showcases,
  ordering sales ranks, pricing specials, catalog brands and public category tree; the existing
  catalog sell units, category tree and sellers eligibility twins). A refusal fails the run and the
  old rows stay. A build that throws is reported `source-unavailable` and logs one data-free warning
  (`search.check-showcase-health.build-failed`: showcase id, Market, correlation id). Two runs that
  overlap (two workers, or a slow run) are harmless: each replaces the Market's rows in one unit, the
  later commit wins, and storefront drops any report whose version or state counter is no longer
  live. The admin list reads the rows (`docs/modules/storefront/storefront.md`).
- **Staleness:** a built answer is kept 30 s, so a sold-out Offer or a seller suspended in that time
  can still show for up to 30 s per API instance; the cart and checkout re-check both, so nothing
  can be bought that should not be. The health rows are at most 15 minutes old.
- **Logging:** when storefront refuses or fails a showcase read, search logs one data-free warning
  (`search.showcase-definitions.unavailable` with the read, the code and the correlation id). A read of
  search's own tables that throws while a showcase is built logs `search.showcase-read.failed` (the
  error's name, Market, correlation id).
- **listed_at:** migration `20261222060100_search_offer_listed_at` adds `offer_documents.listed_at`
  (set on insert only, backfilled from `indexed_at`; no UPDATE grant; default the insert time, so an
  old API instance during a rolling deploy still writes) and the index `(market_id, listed_at DESC,
offer_id)`. `20261222060200_search_product_ratings_rank_idx` indexes the Top rated order. EXPLAIN on
  100k documents: newest 0.15 ms (index only), newest in a 3-category subtree 8 ms (index walk with
  filter), top rated 0.17 ms. An Offer that leaves the index and comes back is listed anew.
- **Deferred:** a cache shared between API instances (FE-20261222-showcase-shared-answer-cache), a
  deeper filtered scan of the ranks (FE-20261222-showcase-deeper-rank-scan), keeping the first listing
  time when an Offer returns to the index (FE-20261222-showcase-listed-at-on-return), health for
  "this page" showcases (FE-20261222-showcase-health-page-context), best-selling brands and
  categories over more than 100 ranks (FE-20261222-showcase-tile-bestselling-depth).

## Related showcase sources (related products phase 1 PR 3, 22 Dec 2026)

Design v2: `/mnt/project-files/design/storefront/related-products/related-products-design-fa.html`.
The sources `similar`, `same-brand`, `same-seller` and `bought-together` (storefront PR 2055) are
filled for the `product` of `GET search/showcases` only. Nothing about the open product comes from
the browser: search reads it itself.

- **Open product.** Its indexed Offers (at most 20, `byProductId`), re-checked with catalog and
  sellers; the featured Offer is the one the product page puts first (lowest unit price, ties by
  Offer id). An unknown product, or one with no Offer a buyer may see (hidden, archived, sellers
  not allowed to sell), gives every related source no candidates: the same answer for all
  (200, the showcase hidden or on its fallback), so the route never tells whether a product exists.
- **Similar.** Candidates are the Offers of the product's deepest live category (catalog's public
  tree; ties by id), at most 200 (`SIMILAR_CANDIDATE_CAP`), widened to the parent's subtree when
  fewer than 8 other products are found (`SIMILAR_MIN_PRODUCTS`). With the order "source" they are
  ordered by facets shared with the featured Offer (attributes, `brand=`, country; food facets left
  out) plus 1 for a price within half to twice the open product's; the approved `food-diet=` and
  `food-free-from=` facets it shares break ties only (no claim on a card); then search's order.
- **Same brand / same seller.** The product's brand from catalog (`brandsOfProducts`) and its
  products (`productIdsOfBrand`); the featured Offer's seller (`browseBySeller`).
- **Bought together.** Ordering's `productsBoughtTogether` (`ordering.product_pairs`, ids only,
  most buyers first, at most 24); a refusal or failure hides the showcase (fail closed). Advisory:
  every product is re-checked like any other candidate.
- **One card per product.** For a related source, each product shows its cheapest Offer that can be
  shown (ties by Offer id); the open product never shows.
- **Cache.** An answer that depends on the open product (source or fallback) is kept in the part
  `related` (at most 500 answers, `SHOWCASE_RELATED_CACHE_ENTRIES`, oldest dropped first) under
  showcase id, live version, state counter and product id, built with the product left out, for 30 s
  and never past a special or window end. The shared part keeps no product (phase 0). An empty
  answer (an unknown or hidden product, or no candidates) is never kept, so made-up product ids
  cannot push real answers out; it is cheap to build again (one Offer read). A product archived
  meanwhile can still show on another product's row for up to those 30 s; every card is re-checked
  when its answer is built. Future: Similar candidates cached per category
  (FE-20261222-related-similar-candidate-cache).
- **Reads.** No new query or index: the same indexed reads as the category, brand and seller
  sources (category GIN `@>`/overlap with `LIMIT 200`, `(market_id, product_id)`, `(market_id,
seller_id)`). The health job skips related showcases (no product to check).

- **Picked (related products phase 5).** `picked` reads catalog's `pickedProducts` for the open
  product (published, not paused links, in the admin's order) through `ShowcaseTiles`, then each
  product's Offers like `chosen`; the open product and Offers a buyer may not see are left out. A
  failed catalog read hides the row (fails closed).

## Personal showcases (showcases phase 5, 22 Dec 2026)

- `GET search/showcases/:id/personal` (use cases `search.list-personal-showcase`, own-resources,
  and `search.list-personal-showcase-guest`, anonymous): fills one live showcase whose source is
  `for-you` or `recently-viewed` for the shopper of the request (session or engagement guest
  cookie, never the query; no query field is allowed). Signals are the personal shelves' own:
  engagement's recent views, empty under `Sec-GPC: 1`, with the customer's switch off, or for a
  guest without `Engagement-Consent: granted`. Then built like every showcase
  (`buildProductShowcase` with the buyer's candidates; catalog and sellers re-check, prices, card
  facts), cut to its count; under the minimum it is null, never filled with other products.
- "Recently viewed": the viewed products, newest first. "For you": best sellers then the browse
  order of the categories viewed (certified categories are never a signal); unlike the for-you
  shelf it is not filled with other best sellers, so a shopper with no views gets null.
- Never cached, `no-store`, no cookie set; nothing of the shopper is logged. The public
  `search/showcases` answer never builds a personal showcase (presentation only, `personal: true`,
  no items), so the shared 30-second cache holds nothing personal; the health job skips it and
  the admin preview answers `from: personal` with the look only.

### Showcase preview with an open product (related products phase 2 PR 5)

`POST search/admin/showcase-preview` takes an optional `product` (a product id; a bad id is `validation.failed` at `product`). The draft is then built as on that product's page: the product leaves every list, and a related source reads for it. Without `product` a related source finds nothing (as on a page without a product).

## Offers page (marketing plan PR 2.6, 25 Dec 2026)

`GET /search/offers?category=&area=&store=&limit=&page=` (use case `search.list-offers`, rule
anonymous, `public-search` rate class, `no-store`): every live offer of the Market a buyer can use.
`limit` 1 to 24 (12), `page` 1 to 100; `area` is the code of the store's own area, `store` its slug.

- **Products (`items`):** the card facts of a special plus `sale`, for every product that costs less
  now: a special price (`pricing.offers-on-special`) or a sale every buyer gets
  (`promotions.salePrices`, the only source of a sale price). Which goods may be on sale comes from
  `PromotionsFacade.saleScopes`; the specials and the scopes each pick candidates in the index
  (`OfferCandidatesReader`): up to 1000 of the 10 000 newest listed, the stores taking turns, so one
  large sale hides neither another store nor the specials. Each unit is then priced by pricing (its
  price now, never the index's) and promotions, at most about 5000 units. A product shows its cheapest
  reduced unit, and the stores take turns on the page too.
- **Composition:** `OffersReader` keeps one Market's list for 60 s from the moment its sources were
  read (5 s from the moment it is ready when a source did not answer), and a list of its own for each
  store asked by `store`, over the same sources. Promotions and a brand's products have a deadline;
  sales that do not answer once are not waited for again in that composition. Every page is checked
  again with catalog and sellers and priced again: an offer that has just ended shortens the page, it
  never shows an old price. `total` is `null` when not every candidate was looked at (a brand longer
  than catalog lists counts as that) or a source did not answer.
- **`facets`:** top categories and areas, each counted with the other filters as they are.
- **`storeOffers`** (first page without a category, at most 12): the stores' own offers that are no
  price of one product, in the terms of `promotions.list-store-offers`; checked against what the
  store sells (`sold-store-offers.ts`, shared with the store directory). `timeZone` is the Market's.
  They come from the kept list: a line that has ended, or whose goods are no longer for sale, is left
  out at once; one that was paused or used up can stay up to 60 s, as in the store directory.
- Left out: the platform's own offers (`FE-20261225-offers-page-platform-offers`), codes, and store
  offers on a category, brand or collection (`FE-20261224-store-offers-goods-groups`).
- 503 `search.unavailable` when the stores, the specials, the prices or the visibility check fail. A
  failed read of promotions leaves its offers out while something else is left to show; when nothing
  is, that is 503 too, never "there are no offers". Promotions switched off is not a failure. Sellers
  answers its own failed read with "nobody may sell", so 100 products or fewer of which none may be
  shown count as not told. A collection that cannot be read is told by `goodsKnown: false` of its
  scope; one that is gone is simply no scope.

## Store directory (storefront sellers page filters, phases 1, 3 and 4, 22 Dec 2026)

`GET /search/stores/directory` (use case `search.store-directory`, rule `anonymous`,
`public-search` rate limit, `Cache-Control: no-store`) feeds the buyer site's All stores page
filters. Search composes it in memory, per Market, cached 60 seconds, from the owners' facades
with the request context unchanged: sellers `publishedStoreDirectory` (new, same published-store
rules and allow-list as the public store list, at most 1000 stores, 30 s cache), catalog
activity labels (archived ones left out), certification `sellerValidCertificateTypes` over the
active types (the canonical valid-now measure; a store fact, never an Offer claim), shipping
`deliveryAvailability` (a method counts if open now or closed only by today's cut-off) and
reviews `sellerSummary` (only at the Market's minimum of ratings; reviews off means no rating
anywhere, no `top-rated` sort and a `rating` filter refused with `ratings-off`). Certification
labels are third-party document types only (CERT-24: a self-declaration is a seller claim and is
not shown as a checked certificate); the label says what the store holds, never anything about
an Offer. The Offer count comes from search's own store read model. Only sellers failing fails
the read (`search.unavailable`); any other source failing shows that group empty and the
composition is reused for 5 s only (a reviews fault keeps ratings on). Concurrent cold requests
share one composition per Market (single flight), in both caches. Known cost: reviews answers one
seller per call (up to 1000 calls at concurrency 8 per cold composition); a batch
`sellerSummaries` in reviews is the follow-up (Mojtaba, DB review of PR 2081;
FE-20261222-sellers-ratings-batch-read).

Filters: `type` (any), `cert` (all), `delivery` (any), `min` (`none` or `le-<minor units>`,
buckets from the stores' own minimums: up to three distinct values, else the 25th, 50th and 75th
percentiles), `new=1` (first approved in the last 60 days), `rating=4`. Facet counts are
disjunctive (each group under the other groups' filters) and list every option, even at 0 (owner
decision: always show every filter, zero options dimmed). Sorts `recommended` (default, owner
decision), `popular`, `top-rated`, `lowest-minimum`, `newest`, `name`, ties by store address. No
buyer, order or staff data is read.
Phase 3 adds the two sales sorts and two filters:

- **Popularity.** The 15-minute job `ordering.rebuild-offer-sales-ranks` also counts, in the same pass
  and with the same exclusions, each store's paid orders of the last 30 days and keeps only a coarse
  tier in `ordering.seller_popularity`: no tier under 3 buyers, then 1, and 2, 3, 4 from 25, 100, 400
  orders (at most 4 orders of one buyer count). A cancelled order or part does not
  count; an order refunded later still does (FE-20261222-sales-rank-stronger-self-purchase-ties).
  No order or buyer count is stored, and
  `ordering.seller-popularity` answers tiers to search in process only. The tier is never in the
  directory's answer, and stores of one tier are ordered by name, so sales cannot be read from it.
- **`popular`**: tier, then name. **`recommended`**: rating points (none yet 1, 3.00 and up 1, 4.00
  and up 2, 4.50 and up 3, lower 0) + tier (0 to 4) + 1 in a store's first 60 days, then name. No paid
  place exists; one would need a visible label. The order can change with the job and the cache, so a
  store may move between two "Show more" reads.
- **`free=1`** and `freeDeliveryOver` on each store: promotions `freeShippingTerms`, the quote's own
  rule, asked for the store's own ServiceArea. Only a store known to deliver has it. While the Market
  gives no free delivery (as in AU until the GST ruling is confirmed) the facet `freeDelivery` is
  `null` and the page hides the option.
- **`offers=1`**: a sellable Offer whose effective price is a special now (`pricing.offers-on-special`,
  at most 10 000 special records; past that the read logs `pricing.offers-on-special.capped` and a
  store whose specials all lie beyond it is missed, FE-20261222-sellers-offers-past-cap), or a live automatic discount of the store itself
  (`promotions.list-store-offers`: the seller's own, or a platform one aimed at chosen or opted-in
  stores; no code, customer group, follower, credit, test or used-up one), checked against the
  store's indexed products. The answer says only that the store has offers, never which.

Seller panel upgrade PR 1.6 adds **`open=1`** ("Open now", ADR-0064), behind the Market's store hours switch:

- The composition keeps each store's open spans of yesterday, today and tomorrow
  (`SellersFacade.storeSchedulesOf` in batches of 100, then `openSpans`), so a cached composition is judged
  against the clock of each request and an opening or closing shows at once. A pause or a changed week shows
  when the composition is rebuilt, at most 60 seconds later.
- The facet `openNow` is `null`, and `open=1` narrows nothing, while the switch is off or the hours cannot be
  read; the site then hides the option. A store whose own schedule cannot be read is never "open".
- With the switch off no schedule is read.

Phase 4 adds the page's Search stores box and the "Stores I follow" filter. The composition and its
cache moved into `StoreDirectoryReader`, which both use cases call:

- **`q`** (2 to 100 characters, blank is none; the same rules as the store search's `q`) keeps the stores
  whose name matches: every typed word starts a word of the name (case, accents, joiners and
  apostrophes ignored), so a name still being typed is found, joined with the hits of the
  `search.search-stores` index read. That index matches whole words and holds only stores with indexed
  Offers, so alone it would miss both; when it fails, the names alone decide. The text narrows the total and
  every facet count, not `all`. It is not kept or logged.
- **`GET /search/stores/directory/me`** (use case `search.my-store-directory`, rule `own-resources`,
  customer session only, `Cache-Control: private, no-store`) takes the same query plus `following=1` and
  adds `facets.following`. The customer comes from the session, never from the request. The follows are read
  from engagement `followedAmong` for each request, under the customer's own context, and are never cached;
  the shared composition holds nothing of a buyer. When engagement cannot answer, the count is `null` (the page
  hides the option) and `following=1` is `search.unavailable`, never a full or empty list that looks
  right. The public route refuses `following` as an unknown field and never carries the count.
- **Storefront.** The page is rendered on the server per request: with the Market's session cookie it reads
  `.../me` through `sessionGet` (session cookies only, `no-store`, past the page-read cache; the query is
  not logged), else, or on 401, the public route. A visitor never sees the option; one who opens a
  `?following=1` link gets a Sign in button and no store. Signing in or out on the page reads it again.
  A list with `q` or `following` is `noindex`.

The full contract is in the build brief (handoffs/sellers-filters/build-brief.md); deferred
items (batch ratings read, free delivery for the buyer's own area, Nearest, delivers to my address, open now, read model past 500 stores, stores I bought
from) are in docs/future-enhancements.

## Half-space in a search query (deferred, 23 Dec 2026)

The query tokeniser (`domain/suggest-query.ts`, `WORD`) ends a word at a zero-width non-joiner (U+200C), so a Persian word
typed with its half-space is searched as two pieces. Storefront texts and popular search words keep the half-space since PR 2160
(docs/modules/storefront/storefront.md, "Half-space in storefront texts"); the query side is
`FE-20261223-storefront-search-query-half-space`.

## A seller closed for buying leaves the lists (tax section PR 0.6, 26 Dec 2026)

Subscriber `search.index-buying-gate-changed` syncs a seller's Offers on `sellers.buying-gate-changed.v1`, as a suspension does. The
event comes from a sweep every 5 minutes, so the index may be that late in both directions; the public reads ask `eligible` live
and drop a closed seller's Offers at once, except showcases (cached up to 30 s) and the store directory (60 s). An opened seller
comes back when the sweep has run. One that closed and opened between two sweeps sends no event: an Offer dropped meanwhile comes
back with its next event or the full rebuild, every six hours (FE-20261226-buying-gate-quick-reopen).
