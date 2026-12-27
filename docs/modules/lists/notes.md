# lists: the shared super list kit, phase 0 (saved filters first)

Speed mode (CLAUDE.md): no G1/G2 or design document. The owner approved the super list plan on
15 Nov 2026 («ساخت»). The decision is ADR-0049.

## What the code does

- `lists.saved_filters` holds the saved filters of every list. `SAVED_FILTER_STORE`
  (`modules/lists/contracts`) is the only way in: `visibleTo`, `find`, `countOwnedBy`, `countShared`,
  `nextPosition`, `add`, `change`, `remove`, `ownedBy`, `reposition`, each with an explicit store (`sellerId`, or `null` for
  the rows that have none).
- `catalog` (admin and seller Products) and `ordering` (admin and seller Orders) use the store
  through their old repository ports; their routes, use cases and rules are unchanged.
- The migration `20261115160000_lists_saved_filters` copies the rows of `catalog.saved_filters` and
  `ordering.saved_filters`. `20261118150000_lists_drop_old_saved_filters` drops the old tables: it
  first copies what old pods saved after the first copy (rows created since that migration began,
  `ON CONFLICT (id) DO NOTHING`, a name clash fails the migration) and takes a newer rename or
  visibility change, then drops. Rows an old pod deleted after the copy stay (a filter is a
  preference). Deploy it only when no pod of the release before the shared store runs. Before
  deploying, compare the per-list row counts of old and new tables on a copy of production.

## B0-1b (admin)

- `registerLists(owner, definitions)` registers a module's lists (ADR-0049, "B0-1b"). A new admin
  list adds one `ListDefinition` (key `admin.<module>.<list>`, `viewKey`, `shareKey`, payload
  parser) and the key to `LISTS_AUDIT_LIST_KEYS`; it never reads `lists.saved_filters` itself.
- Routes: `GET/POST /lists/admin/saved-filters`, `PUT /lists/admin/saved-filters/order`,
  `PUT/DELETE /lists/admin/saved-filters/:id`. The old catalog and ordering routes stay until the
  panels move.

## Admin Sales lists (ordering)

`ordering` registers three more admin lists, guarded like Orders (`ordering.order.view`, share
`ordering.saved-filter.share`); no migration (the `list_key` CHECK is a pattern). Payloads are
closed (`v: 1`; date filters are relative presets, never dates; search text is never saved):

- `admin.ordering.shipments`: tab
  `all|attention|awaiting-acceptance|to-prepare|ready|pickup-waiting|shipped|delivered|cancelled|refunded`;
  filters `deliveryMethod`, `attention`, `cancelKind`, `paid`, `shipped`; sort
  `paid|accept-by|ready|shipped|delivered|total` (seller accept flow phase 5, 2026-12-03).
- `admin.ordering.delivery-costs` (Fulfilment > Deliveries, 2026-12-04): tab
  `all|cost-over-cap|in-progress|delivered|cancelled`; filters `deliveryMethod`
  (`instant|same_day|scheduled`), `fleet`, `paid`; sort `paid|fleet-price|margin` (`buyer-paid`
  is still accepted in old saved filters; the panel ignores it).
- `admin.ordering.refunds`: tab `all|pending|succeeded|failed`; filters `reason`, `actor`,
  `lossBearer`, `ledger`, `requested`; sort `requested|settled|amount`.
- `admin.ordering.documents` (the Invoices page): tab `order-confirmation|credit-note`; filter
  `issued`; sort `issued|amount`.

## Certification and sellers lists (phase 3)

`certification` and `sellers` register four admin lists; no migration (the `list_key` CHECK is a
pattern). Each `viewKey` is the key its list route checks; each `shareKey` is the module's new
unprotected `<module>.saved-filter.share` (no default role lists it yet, like
`ordering.saved-filter.share`). The payload is one closed shape, `closedListPayloadParser`
(`contracts/closed-list-payload.ts`): `{v: 1, view, filters?, sort?, direction?}`; date filters
are the Sales lists' relative presets; search text, the seller link and paging are never saved.

- `admin.certification.issuer-requests` (36; `certification.issuer.view`): view `all`; filters
  `type` (a type code), `submitted` (preset); sort `submitted|type`.
- `admin.certification.review-queue` (17; `certification.seller-certificate.view`): view
  `all|initial|resubmission|renewal`; filters `type`, `submitted`; sort `queue|submitted|type`.
- `admin.sellers.health-queue` (16; `sellers.seller.view`): view `all` or a health measure;
  filters `minScore`, `maxScore` (digits 0 to 100, min not above max); sort `score|name|day`.
- `admin.sellers.list` (15; `sellers.seller.view`): view one of the seven tabs; filters `kind`
  (Awaiting review only), `outsideArea: true` (Incomplete only), `areaCode` (not on a state tab);
  sort `queue|name`, and a state tab takes only `queue`, `desc` (as the list route).

## System requests queue (system-requests)

`system-requests` registers `admin.system-requests.requests`, guarded by the queue's own view key
(`system-requests.request.view`) and a share key of its own (`system-requests.saved-filter.share`,
protected like every key of that module); no migration. The payload is closed: `v: 1`, `view`,
`filters` (`area`, `risk`, `status` as lists of words; `from` and `to` as calendar days; `overdue:
true`), `sort`, `direction`. Search text and the deep-link subject are never saved.

## B0-2 column preferences

- `lists.column_preferences` keeps the columns a user chose per list (one row per account and list,
  per store later), behind `COLUMN_PREFERENCE_STORE`. A list opts in with `columns` (its column ids)
  on its `ListDefinition`; the panel's own column ids must stay the same.
- Routes: `GET/PUT/DELETE /lists/admin/column-preferences` (`listKey` in the query or body). No
  audit: it is a personal preference. Ids the list no longer offers are dropped on read.

## B0-1b (seller)

- Routes: the same five as the admin ones under `/lists/seller/saved-filters`. The use case bodies
  are shared (`handleSavedFilter*`); the seller classes only declare their own access
  (`own-resources`, `whenSellerNotApproved: 'allow'`, so a store still onboarding can use them).
- `ListDefinition.scope`: `store` (default; rows kept per store, shareable with the store through
  `shareKey`) or `account` (rows kept per seller account across its stores, `seller_id` null).
  `shareKey` is optional: without it a filter is always private. `seller.catalog.products` is
  store-scoped with the own-share key; `seller.ordering.orders` is account-scoped with no share key.
- An acting-as (Login as Seller) session is refused with `access.acting-as-refused` (403) in every
  use case; admin and seller lists never answer each other's routes.

## B0-2 (seller)

- Routes: `GET/PUT/DELETE /lists/seller/column-preferences`, same bodies as the admin ones. The
  handler functions (`handleColumnPreference*`) are shared; the seller classes declare their own
  access (`own-resources`, open while the store is onboarding). A store-scoped list keeps one choice
  per member and store, an account-scoped list one per account (`seller_id` null).
- `seller.catalog.products` offers `code, updated, created, offers, type` and
  `seller.ordering.orders` offers `paid, delivery, items, total`; `panel-columns.spec.ts` pins both to
  the seller panel's `OPTIONAL_COLUMNS`.

## Phase 4 lists (PR10)

- Registered admin lists: `admin.commission-payouts.payouts` (21), `admin.commission-payouts.disputes`
  (23), `admin.commission-payouts.money-differences` (accounting 1.4), `admin.payments.connected-accounts` (22), `admin.payments.stripe-events` (accounting 1.5), `admin.wallet.credit-requests` (24),
  `admin.customers.deletion-requests` (25) and `admin.blog.posts` (26). Each `viewKey` is the key
  its list use case checks; each `shareKey` is its module's `<module>.saved-filter.share`
  (customers reuses `customers.saved-filter.share`).
- Their payload is one closed shape, `savedListPayloadParser` (`contracts/saved-list-payload.ts`):
  `{v: 1, view, q?, filters, sort, direction}`, `view` only for a list with views (the Seller
  accounts list has none), no paging or columns. The view, `q` and filters go through the list's own
  selector reader, so a saved value is one the list accepts; the stored form is canonical (ids in
  lower case, instants as ISO text in UTC, minor units as digits). Every saved text (`q` and each filter
  value) must be a string: `null` or another type is `type`, a control, private-use, surrogate or
  unassigned character is `format`, and blank text is left out.
- Accounting PR 0.1 moved lists 21 to 24 to `closedListPayloadParser` when the admin panel got their
  saved filters: `{v: 1, view, filters?, sort?, direction?}` in the words of the filter panel, dates
  as relative presets, no `q`, no ids. List 22 saves its status tab as `view`. No panel ever wrote the
  older shape. The panel side is `useSavedTabs` (`apps/admin/src/sales/use-saved-tabs.tsx`).
- The compact lists 27 and 28 got saved filters in seller page v2 phase 6 (`admin.commission-payouts.seller-ledger`
  and `admin.commission-payouts.seller-holds`, view key `commission-payouts.settlement.view`, share key
  `commission-payouts.saved-filter.share`): closed document `{v: 1, view: 'all', filters, sort, direction}`;
  the seller comes from the page, never from the document. The seller Earnings › Payouts list (33),
  `seller.commission-payouts.payouts`, is on the seller routes (B0-1b): store-scoped, view key
  `commission-payouts.earnings.view` (as its export), share key
  `commission-payouts.own-saved-filter.share` (the Seller Owner holds it with no seed change), no
  views (the status tabs are a filter). The seller panel still has to call these routes.
- The Ledger page of every seller (accounting PR 2.3) saves the same document as list 27 under its own key,
  `admin.commission-payouts.ledger`; the seller and the search are not saved.

## The purge of an abandoned seller application

`SELLER_LIST_ERASER` deletes the saved filters and column choices of one seller: the rows of the store and, for
account-scoped lists such as `seller.ordering.orders`, those of the accounts it is given. Its only caller is
`sellers.erase-purged-access` (sellers design 8.4), before `identity` erases the accounts.

## Not here yet

- The switch of the panels to the generic `/lists/*` routes.

مواردی که به آینده موکول شده‌اند در فهرست متمرکز هم ثبت است: `docs/future-enhancements/` (بخش‌های زیرساخت، کاربران و دسترسی، پنل ادمین، محتوا و اعلان).
