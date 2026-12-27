# Physical data model — `catalog` schema (G2)

**Author:** Mojtaba (database-designer) — 2026-10-07
**Status:** G2 approved 2026-10-07. Ali (cto) signed with B1 and B2 applied and Q-K8 ruled; Hassan (security-tester) accepted with conditions M1 to M3 and L1 to L5, applied (L4 not added, reason in 3.15); Mohammad answered Q-K1 to Q-K15. Nothing here exists yet. This document is the
specification the `catalog` migrations are written from; each migration still needs my sign-off.
It applies every item of D 17.1 (items 1 to 12; map in 12) and the rulings recorded in D 19.2.
Open points: sections 13 and 14.
**Ground truth:** `docs/design/domain/catalog.md` (Mohammad's G2 domain design, final for G2 and
signed by Ali and Hassan; cited as **D**, for example "D 5.4"); `docs/modules/catalog/brief.md` (G1
approved 2026-10-03, "brief s5"); `docs/design/data/platform.md` (**platform.md**; 10.2 grants, 10.9
partial indexes); `docs/design/data/identity.md` (**ID-data**, conventions C1 to C11);
`docs/design/data/sellers.md` (**SL-data**, S1 to S10); `docs/design/data/certification.md`
(**CE-data**, CE1 to CE7, the insert-only pattern of its 6.1 and the raw-helper terms of its 7.2);
`docs/design/domain/platform-persistence-and-events.md` (**P**; PM1 to PM8, I7, 4.2); ADR-0003,
ADR-0004, ADR-0006, ADR-0007, ADR-0009, ADR-0010, ADR-0012, ADR-0016, ADR-0024 (decisions 1, 5),
ADR-0025, ADR-0026, ADR-0028.
**Prisma models:** `prisma/schema/catalog.prisma` (new); `base.prisma` gains `"catalog"` in `schemas`
(shared file, in the PR of migration 1).

## 1. Scope and table list

The physical design of everything D asks the database to hold for slices 1 to 26 (D 15.1): tables,
constraints, access paths with measured plans for the hot reads, grants, the migration plan per
slice, retention and erasure. It does not change the domain model; where a mapping needed a choice D
did not make, the choice is mine and is listed in 13 for Mohammad.

ADR-0009 patterns: **V1** for product revisions, platform-category revisions, attribute-definition
and family revisions (root with pointers, insert-only revision rows); **V4** for revision decisions,
Offer history, tag history and Offer publication decisions (insert-only). The relaxation requests
carry a one-way status under a guard trigger (3.21).
**V2** and **V3** are not used (prices are `pricing`'s; the order snapshot is `ordering`'s).

**No price, Cost, stock, quantity or "sellable" column exists in this schema** (ADR-0024 d1, d5;
D 2.2). A catalog test of `pnpm test:db` fails if any column of schema `catalog` matches
`price|cost|amount|currency|stock|quantity|sellable|available` (11, follow-up 15).

| Table | Holds (D 2.1) | Pattern | Slice |
|---|---|---|---|
| `outbox`, `inbox` | Events of the module (PM1, PM4) | Queue | 1 |
| `products` | `Product` root: scope, type, family, code, owner, status, pointers, flags | V1 owner | 1; pointers 4; flags 13, 18 |
| `product_variants` | The variant registry (D 2.3 M-1) | Root child, one-way state, guard trigger | 1 |
| `product_code_counters` | The per-Market sequence for `productCode` (D 4.1) | Counter, one row per Market | 1 |
| `category_trees` | One row per Market: the tree version (serialises structural edits; cache key) | Counter | 2 |
| `platform_categories`, `platform_category_revisions`, `platform_category_revision_names` | `PlatformCategory` root, revisions of name and parent | V1 | 2 |
| `attribute_definitions`, `attribute_definition_revisions`, `attribute_definition_revision_options`, `attribute_families`, `attribute_family_revisions`, `category_attribute_links`, `category_attribute_link_revisions` | `AttributeDefinition`, `AttributeFamily`, `CategoryAttributeLink` | V1 | 3 |
| `product_working_copies` | The working copy (D 2.3 M-2) | Mutable, one per product | 4 |
| `product_revisions`, `product_revision_texts`, `product_revision_categories`, `product_revision_variants` | Revision content | V1 revision, insert-only + trigger | 4 |
| `product_revision_decisions` | One terminal outcome per revision, with the named checks (D 8.3a) | V4, insert-only + trigger | 4; checks 10 |
| `rate_counters` | Every limit of D 8.4 | Transient counters | 4 |
| `offers`, `offer_history` | `Offer` root and its history (D 2.3 M-3) | Root; history V4 | 7 |
| `offer_tags`, `offer_tag_history` | `OfferTag` with the claim copy (D 5.4); tag history with the entry path | Entity of the Offer; history V4 | 8 |
| `offer_publication_decisions` | First-publication review of an Offer, with named checks | V4 | 10 |
| `tag_reevaluation_requests` | Fan-out and handler work items (D 5.4, 5.5) | Work queue | 11 |
| `product_images`, `product_image_renditions`, `product_revision_images` | `ProductImage`, its renditions, the revision's ordered images | Root; renditions and revision images insert-only | 13 |
| `claim_text_rescans` | Rescan progress (D 6.4) | Job state | 18 |
| `attribute_relaxation_requests` | Two-admin rule for `material` relaxations (D 8.2, 19.2 item 8) | One-way status, guard trigger | 21 |
| `product_url_keys` | URL key per Market (CAT-12) | Held / retired keys | 22 (Q-K9) |
| `attribute_value_suggestions` | A seller's request for a value a select attribute lacks (attributes A5) | One-way status, guard trigger | 30 |
| `seller_categories`, `seller_category_names`, `category_proposals` | `SellerCategory`, `CategoryProposal` | Roots | 23 |
| `seller_import_jobs`, `seller_import_rows`, `seller_import_photos` | The seller import (3.31; replaces the 3.24 outline `import_jobs`, `import_job_errors`) | Job root; rows and photos cascade | 24 (domain 14c) |
| `ai_listing_suggestions`, `ai_claim_flags` | AIS-03, AIA-03 (outline) | Purged with the draft; insert-only | 25, 26 |
| `saved_filters` | A named saved view of an admin list (3.28) | Preference; physical delete | Catalogue > Products |
| `platform_import_jobs`, `platform_import_rows` | The admin import of PLATFORM products and one result per data row (3.29) | Job root; rows cascade | Catalogue > Products |

```
           sellers / identity / certification (other schemas: ids only, no FK)
                     | seller_id, *_account_id, certificate_*, issuer_id, policy_revision_id
 category_trees (1 per Market)
 platform_categories --< platform_category_revisions --< platform_category_revision_names
   | (parent_id, merged_into_id: same-table FKs; no-cycle trigger)
 attribute_definitions --< attribute_definition_revisions --< ..._revision_options
   |-- attribute_relaxation_requests (open -> confirmed | cancelled | expired)
 attribute_families --< attribute_family_revisions
 attribute_definitions --< attribute_value_suggestions >-- products (open -> approved | mapped | rejected)
 product_code_counters (1 per Market)
 products (published_/pending_revision_id: same-product FKs)
   |--< product_variants (one-way state)            |-- product_working_copies (0..1)
   |--< product_revisions --< _texts, _categories >-- platform_categories
   |         |              --< _variants >-- product_variants (same product, never retired)
   |         |              --< _images >-- product_images --< product_image_renditions
   |         |-- product_revision_decisions (0..1)
   |--< offers (seller_id never changes; shelf: same-seller FK) >-- seller_categories
           |--< offer_history          |--< offer_publication_decisions
           |--< offer_tags --< offer_tag_history
 tag_reevaluation_requests, claim_text_rescans, rate_counters, product_url_keys,
 category_proposals, seller_import_jobs --< seller_import_rows, seller_import_photos, ai_*, outbox, inbox
```

Every table carries `market_id` and `tenant_id`. No table holds money: ADR-0007 has nothing to apply
here (the tax category is a code, D 2.3 M-6).

## 2. Conventions

ID-data C1 to C11, SL-data S1 to S10 and CE-data CE1 to CE5 apply unchanged: `market_id varchar(8)`
and `tenant_id text` with their CHECKs (C1); UUIDv7 ids from `IdGenerator`, `timestamptz(6)` from
`Clock`, no column defaults, no sequences, no enum types (C2); composite FKs `(market_id, <parent>_id)`
→ `(market_id, id)` with `ON UPDATE RESTRICT` (C3, PM6); FKs stay in the schema and "who did it"
columns are plain ids (C4); indexes lead with `market_id` (C7); codes from Market configuration are
`text` with a pattern CHECK, codes fixed by the design are closed lists (S8); READ COMMITTED (S9);
same-parent FKs carry the discriminating column (CE4); contract enums keep the domain's spelling
(CE5). Catalog-specific readings:

| # | Convention |
|---|---|
| CA1 | **Version (PM5, D 2.1).** Every root of D 2.1 has `version integer NOT NULL` CHECK `>= 1`: `products`, `offers`, `platform_categories`, `attribute_definitions`, `attribute_families`, `seller_categories`, `category_proposals`, `product_images`, `seller_import_jobs`. Entities (variants, working copy, revisions, tags) have none: a change to them raises the root's version (P 10) |
| CA2 | **Model names start with `Catalog`** (C9): `CatalogProduct`, `CatalogOfferTag`, `CatalogOutbox`, with `@@map` |
| CA3 | **Insert-only tables** (D 11.4, 17.1): revisions and their content children, decisions, Offer history, tag history, publication decisions, revision images, renditions, category and attribute revisions, AI claim flags (relaxation requests carry a one-way status, 3.21). The application holds `SELECT, INSERT` only, **and** the CE-data 6.1 triggers refuse `UPDATE`, `DELETE` (row) and `TRUNCATE` (statement) for every role, the owner included, through one function `catalog.reject_mutation()` (5.1); one exception: the Offer history of a purged seller is deleted (10.1). No product, variant or Offer row is ever physically deleted (D 4.1, Q-K2): a discarded draft keeps its product row (`discarded`), its Offer (`deleted`) and its variants (`retired`); only the working copy, the draft image rows and AI suggestions are deleted (10.1) |
| CA4 | **Codes.** Product type codes, condition codes, tax category codes, review reason codes, review check codes, family and attribute codes are Market or registry configuration: `text` CHECK `^[a-z][a-z0-9_-]{0,63}$` (S8). Certification type codes in tags: the same pattern (a validated vocabulary code, D 19.2 item 10). Locales: the CE-data 3.3 BCP 47 CHECK |
| CA5 | **Text.** Customer-visible text is clear (business content, D 11.1) and gets the S7 class: no outer spaces, no C0/C1 control and no bidi formatting character, with a length bound per column. ZWNJ and ZWJ are allowed by the CHECK (D 6.3: the joining-script rule is `PlainText`'s, which a CHECK cannot express) |
| CA6 | **Per-locale text** that is queried (product name, category names) is a row per locale; text that is only read whole (Offer description, image alt text, variant labels, attribute values) is `jsonb` CHECK `jsonb_typeof = 'object'` with locale keys, validated by the aggregate. This is my answer to spike 1 (D 15.3): rows where a query or index needs them (categories, variants, images, names), `jsonb` where nothing queries inside (13 Q-K1 for Mohammad) |
| CA7 | **Variant ids are minted by the server** (D 17.1 item 2). The database cannot see who minted an id; it refuses anything that is not a UUIDv7: CHECK `substring(id::text, 15, 1) = '7'` on `product_variants.id` (PostgreSQL 16 has no `uuid_extract_version`), so a client-made v4 id that slipped through the closed input schema fails `23514`. Prisma has no `@default` on the column |

## 3. Tables

Columns of C1 are omitted. Hand-written SQL (CHECKs, partial indexes, triggers, grants) is listed per
migration in 8. "Privileges" lines are in 7.

### 3.1 `products` (slice 1; pointers slice 4; flags 13 and 18)

| Column | Type | Null | Slice | Notes |
|---|---|---|---|---|
| `id` | `uuid` | no | 1 | PK |
| `scope` | `text` | no | 1 | CHECK `PLATFORM`, `SELLER` (ADR-0010) |
| `owner_seller_id` | `uuid` | yes | 1 | C4. CHECK `products_owner_check`: `(scope = 'SELLER') = (owner_seller_id IS NOT NULL)` (D 2.1). Promotion (CAT-44) sets `scope` and clears the owner in one statement |
| `created_by_seller_id` | `uuid` | yes | 1 | The seller who created it; never updated (column grant). Keeps the origin after promotion without a history read |
| `type_code` | `text` | no | 1 | CA4 pattern. Updatable by the application role only together with `variant_model`, and only from `simple`/`single` to `configurable`/`options` (trigger `products_type_change_guard`, variants V9, D 4.2a); every other change is refused (`23514`). Column grant `UPDATE (type_code, variant_model)` only. The partial unique of 3.2, the `variant_no = 1` CHECK and the discard rule are unaffected: after the change the row is `options` |
| `variant_model` | `text` | no | 1 | CHECK `single`, `options` (the handler's `variantModel`, D 3.2). Changes only with `type_code` (above). Target of the variant FK (3.2), which cascades the change to the variant row |
| `family_code` | `text` | no | 1 | CA4; changes only with a revision pointer (trigger `products_family_follows_revision`; A4, CAT-10 change): the family of the last accepted submit (the database guards the timing, not the value: the application resolves it from the primary category) |
| `product_code` | `text COLLATE "C"` | no | 1 | From `product_code_counters` (3.3), never input. CHECK `^[A-Z0-9][A-Z0-9-]{3,31}$`. **Unique `(market_id, product_code)`** (D 17.1). Never updated |
| `status` | `text` | no | 1 | CHECK `draft`, `discarded`, `unpublished`, `published`, `matched`, `withdrawn`, `retired` (D 4.1; `discarded` terminal, Q-K2) |
| `discarded_at` | `timestamptz(6)` | yes | 1 | CHECK `products_discarded_check`: `(status = 'discarded') = (discarded_at IS NOT NULL)`; CHECK `status <> 'discarded' OR (published_revision_id IS NULL AND pending_revision_id IS NULL)` (a backstop: a discarded product has no published or pending revision; "never submitted" itself is the use case's check. Added with the pointers in migration 4) |
| `own_brand` | `boolean` | no | 1 | CAT-46; insert writes `false` |
| `matched_into_product_id` | `uuid` | yes | 1 | FK `(market_id, matched_into_product_id)` → `products`. CHECK `(status = 'matched') = (matched_into_product_id IS NOT NULL)`; CHECK `<> id` |
| `promoted_at`, `retired_at`, `withdrawn_at` | `timestamptz(6)` | yes | 1 | CHECK `(status = 'retired') = (retired_at IS NOT NULL)`, the same for `withdrawn`; `promoted_at IS NULL OR scope = 'PLATFORM'` |
| `paused_at`, `paused_by_account_id` | `timestamptz(6)`, `uuid` | yes | 1 | The admin pause (domain 4.1a). CHECK `(paused_at IS NULL) = (paused_by_account_id IS NULL)` and `paused_at IS NULL OR status = 'published'`. Migration `20261031100000_catalog_product_pause` (reviewed by Mojtaba, 2026-10-31) |
| `published_revision_id` | `uuid` | yes | 4 | V1 pointer. FK `(market_id, id, published_revision_id)` → `product_revisions (market_id, product_id, id)`: only a revision **of this product** (CE4). CHECK `status NOT IN ('published', 'retired') OR published_revision_id IS NOT NULL` |
| `pending_revision_id` | `uuid` | yes | 4 | **The one pending revision** (VER-01; D 17.1 "at most one pending revision per product"): one column, so the rule holds by construction, as CE-data 3.4. Same-product FK. CHECK `pending_revision_id IS NULL OR pending_revision_id IS DISTINCT FROM published_revision_id` |
| `pending_submitted_at` | `timestamptz(6)` | yes | 4 | Queue sort key, written with the pointer in the same statement. CHECK `(pending_revision_id IS NULL) = (pending_submitted_at IS NULL)` |
| `claim_text_flagged_at` | `timestamptz(6)` | yes | 18 | D 6.4 |
| `photo_taken_down_at` | `timestamptz(6)` | yes | 13 | D 10.5 |
| `last_changed_at` | `timestamptz(6)` | no | 1 | Every save of the root; the working-copy inactivity anchor (10.2). CHECK `last_changed_at >= created_at` (`products_last_changed_at_check`) |
| `version`, `created_at` | | no | 1 | CA1 |

- Unique `(market_id, id)` (C3) and `(market_id, id, variant_model)` (target of 3.2).
- **Partial unique `(market_id, published_revision_id) WHERE published_revision_id IS NOT NULL`**: the
  join "published product of this revision" used by the category re-ask (A9) and the name search
  (A13); unique because a revision belongs to one product.
- **No `DELETE` grant** (Q-K2). `own-product.delete` of a never-submitted draft and the prune job set
  `discarded` (10.1); the row leaves every list and read by its status (A5 filters
  `status <> 'discarded'` over its existing index; drafts are a small share of a seller's rows).

### 3.2 `product_variants` (slice 1; D 2.3 M-1, D 17.1 item 2)

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK. CA7 (UUIDv7 only, server-minted) |
| `product_id` | `uuid` | no | FK `(market_id, product_id, variant_model)` → `products (market_id, id, variant_model)`, `ON UPDATE CASCADE` (V9: the Add sizes change reaches the variant row; was RESTRICT; re-added `NOT VALID`, then validated) |
| `variant_model` | `text` | no | Copy bound by that FK |
| `variant_no` | `integer` | no | V2. 1, 2, 3 ... per product in creation order, minted by the aggregate (highest ever used + 1, so a retired number is never reused). CHECK `>= 1`; CHECK `variant_model <> 'single' OR variant_no = 1`; unique `(market_id, product_id, variant_no)`; immutable (guard trigger). The variant code `{product_code}-{nn}` is derived, not stored. Migration `20261104030000_catalog_variant_number` backfills in `(created_at, id)` order with the guard trigger off for that one statement |
| `state` | `text` | no | CHECK `proposed`, `published`, `retired` |
| `created_at` | `timestamptz(6)` | no | |
| `published_at`, `retired_at` | `timestamptz(6)` | yes | CHECK `(state = 'retired') = (retired_at IS NOT NULL)`; `state = 'proposed' OR published_at IS NOT NULL OR state = 'retired'` |

- **Simple variant never retired** (D 2.1): enforced by the guard trigger, not a CHECK, because of
  the one exception on discard (below, Q-K15): `single` → `retired` is refused (`23514`) unless the
  product is `discarded`. **Partial unique `(market_id, product_id)
  WHERE variant_model = 'single'`**: exactly one variant row for a Simple product (measured).
- Unique `(market_id, id)` and `(market_id, product_id, id)` (target of 3.10's same-product FK; also
  the count path of the variant limit, 6.3 A16).
- **Guard trigger `product_variants_guard`** (5.1; measured): refuses a change of `id`,
  `product_id`, `variant_no`, `created_at`, and of `variant_model` except `single` → `options` (the cascade of Add sizes, V9: `variant_model` leaves the `IS DISTINCT FROM` tuple and gets its own rule); allows only `proposed → published`, `proposed →
  retired`, `published → retired`; refuses every `DELETE` (Q-K2). So a retired id is
  never revived and never re-enters `proposed` or `published` (D 17.1 item 2), for every role. A
  second trigger on `product_revision_variants` refuses a retired variant in any new revision (3.10).
- An id is never reused: ids are UUIDv7 from `IdGenerator`, and no variant row is ever deleted
  (Q-K2: a discarded draft retires its variants with `catalog.variant-removed.v1`).
- Simple products on discard: D 2.1 says a `single` variant is never retired, yet D 4.1 retires every
  non-retired variant of a discarded draft. The guard trigger's rule: `single` → `retired` only when the product row is already
  `discarded` (the discard unit updates the product first; the trigger reads it, same unit). Q-K15.
- The `catalog.variant-removed.v1` outbox row is written in the unit that sets `retired` (the
  working-copy save or the publish; D 2.3 M-1, B2). That unit raises the product's version by one per
  event, in a fixed order (Q-K3).

### 3.3 `product_code_counters` (slice 1)

PK `(market_id)`; `next_value bigint NOT NULL` CHECK `>= 1`; `tenant_id`. The creating unit takes the
next value with one Prisma `update … { nextValue: { increment: 1 } }` (one statement, row lock held
to commit), formats it into `product_code`, and inserts the product. Product creation is a few per
minute per Market, so the row lock is not a hot spot; a gap after a rollback is harmless. Seeded by
migration? No: the first creation `upsert`s the row (C10 pattern). Grants `SELECT, INSERT, UPDATE
(next_value)`.

### 3.4 `category_trees`, `platform_categories` and their revisions (slice 2)

`category_trees`: PK `(market_id)`; `version integer NOT NULL` CHECK `>= 1`. Every structural change of
the Market's tree (create, move, merge, archive, promote of a seller category) raises it with a
guarded `updateMany … where version = $v` in its unit. Two effects: (1) two moves that would form a
cycle together cannot both commit (the second is stale), which the per-row trigger alone cannot
guarantee under READ COMMITTED; (2) a process may keep the loaded tree in memory keyed by
`(market, version)` and check it with one primary-key read per request (A8). Not Redis; the
database stays the source of truth.

`platform_categories`:

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK. A promoted seller category keeps its id (D 4.7): the promotion inserts this row with that id |
| `parent_id` | `uuid` | yes | FK `(market_id, parent_id)` → `platform_categories`. CHECK `<> id`. NULL = a root |
| `vertical_root_code` | `text` | yes | Optional Vertical root marker (CA4); CHECK `vertical_root_code IS NULL OR parent_id IS NULL` |
| `slug` | `text COLLATE "C"` | no | CHECK `^[a-z0-9]+(-[a-z0-9]+)*$`, 2 to 80. **Unique `(market_id, slug)`** (D 17.1) |
| `status` | `text` | no | CHECK `active`, `hidden`, `merged`, `archived` (`hidden` added by categories C2: reversible, the category leaves menus and filters, products stay on sale) |
| `merged_into_id` | `uuid` | yes | FK to `platform_categories`. CHECK `(status = 'merged') = (merged_into_id IS NOT NULL)` |
| `published_revision_id` | `uuid` | yes | Current revision (name, parent). FK `(market_id, id, published_revision_id)` → revisions of this category. Nullable (Q-K10, as CE-data 3.1): the creating unit inserts the root with NULL, then revision 1, then sets the pointer; NULL is never visible after commit. Plain FK, no deferred constraint |
| `created_by_kind` | `text` | no | CHECK `seed`, `admin` (D 17.1 item 4). Never updated |
| `version`, `created_at` | | no | CA1 |
| `position` | `integer` | no | Order among siblings (roots are siblings). CHECK `>= 0`. **Unique `(market_id, parent_id, position)`**, `NULLS NOT DISTINCT`, `DEFERRABLE INITIALLY IMMEDIATE` (constraint `platform_categories_market_id_parent_id_position_key`): a reorder swaps in one unit through a parking value (2 000 000 000) so no check is deferred in the C3a code; the constraint stays deferrable. Backfilled by the order of the first-locale name per parent (lower-case, then slug). A row inserted without one, or with `-1` (the seed repository), goes last among its siblings under a transaction advisory lock on the sibling set (trigger `platform_categories_default_position`, `BEFORE INSERT`), so concurrent inserts take consecutive positions. Since `20261209130000_catalog_category_position_tree_lock` the trigger first takes the Market's tree lock (the `category_trees` row, created at version 1 when missing), as every editor write does: the editor numbers a move, merge or archive in the application from the tree it read under that lock, so a numbered insert must wait for an open editor unit and count its rows (before, a raw or seed root could take the place an open move had just given; CI main 1581071, 9 Dec 2026). Order: tree row, then the sibling advisory lock, the editor's order. Test `catalog-category-position-lock.db-spec.ts` |
| `hidden_by_id` | `uuid` | yes | C3a. The category whose Hide cascaded to this one; NULL when hidden on its own. FK `(market_id, hidden_by_id)` → `platform_categories`; CHECK `hidden_by_id IS NULL OR (status = 'hidden' AND hidden_by_id <> id)`. Show restores exactly the descendants that name the shown category here |
| `show_in_menu` | `boolean` | no | Default `true` |
| `image_id` | `uuid` | yes | The category image (C3c): FK `(market_id, image_id, id)` → `category_images(market_id, id, category_id)`, so a category points only at its own image in its own Market, and the current image cannot be deleted. Set and cleared only by the image use cases, never by a details save |
| `seo_title`, `seo_description` | `text` | yes | English only. CHECK 1 to 60 and 1 to 160 characters, trimmed, no control or bidi characters |
| `seo_noindex` | `boolean` | no | Default `false` |

- **No-cycle trigger** `platform_categories_no_cycle` (BEFORE INSERT OR UPDATE OF `parent_id`): walks
  the ancestors of the new parent one PK probe at a time (a loop, not a recursive query) and refuses
  the row if it meets itself, **or when the walk reaches the depth cap of 64** (`23514`; a 65th level
  is refused rather than accepted unchecked; Ali, Q-K8). Measured: moving a node under its own
  descendant and inserting a 65th level are both refused. SQL in 5.1. With the tree-version row it is a backstop to
  the aggregate's check (D 2.1 "acyclic").
- Index `(market_id, parent_id)` for the tree editor's child lists. The full-tree read (A8) is a
  sequential read of the Market's rows (2,000 rows: 0.6 ms).
- `platform_category_revisions` (insert-only): `id` PK; `category_id` FK; `revision_no` unique per
  category; `parent_id` (the parent at that revision, no FK: history may name an archived id, C4);
  `change_kind` CHECK `created`, `renamed`, `moved`, `merged`, `archived`, and (C2) `details-changed`,
  `reordered`, `hidden`, `shown`, `slug-changed`, `discarded`; `reason text` NULL, CHECK 10 to 500
  characters, trimmed, no control or bidi characters (required for `moved`, `merged` and `archived` by
  the use case, not by a CHECK: a seed row has none); `author_kind` CHECK `seed`,
  `admin`; `author_account_id` (NULL iff seed); `created_at`. Unique `(market_id, category_id, id)`.
- `platform_category_revision_names` (insert-only): PK `(market_id, revision_id, locale)`; `name text`
  1 to 120, CA5.
- `platform_category_revision_texts` (C2, insert-only): PK `(market_id, revision_id, locale)`; `name`
  as above (CA5); `short_description` NULL, CHECK 1 to 300; `keywords text[]` NOT NULL default `{}`, CHECK
  (no function, so PUBLIC executes nothing new: the array is joined with U+0001 and matched against a regex; at most 20, none NULL, each 1 to 40 characters, trimmed). It carries
  everything a locale says about a revision. The migration copied every existing name into it; the
  names table is kept (readable, insert-only) and the trigger `platform_category_revision_names_copy_to_texts`
  copies each new name row (`ON CONFLICT DO NOTHING`) until the editor (C3) writes the texts itself.
- `platform_category_slug_history` (C2, insert-only): PK `(market_id, slug, retired_at)`; `category_id`
  FK `(market_id, category_id)`; slug shape as the live slug. A slug retired by one category is not
  given to another for 12 months: the use case checks, and trigger `platform_categories_slug_not_recently_retired`
  (`BEFORE INSERT OR UPDATE OF slug`) refuses what it missed (`23514`); the category's own old slug may
  return. The key lets a slug be retired again after a later reuse; a lookup takes the latest row (the
  redirect is for a slug nobody holds now). Index `(market_id, category_id)`.
- **Slug is in the application's `UPDATE` list since C3a** (`GRANT UPDATE ("slug", "hidden_by_id")`). The
  Change URL name use case writes the old slug into this history in the same unit as the update; the
  trigger above refuses a slug another category retired in the last 12 months.
- The seed only inserts (D 7.2, B4): the application has no grant that a seed could use to rewrite a
  category other than the editor's column list, and the seed use case has no update path. A test
  applies the seed twice and asserts no `UPDATE` reached the table (statement counter of the unit).

#### `category_images`, `category_image_renditions` (categories C3c)

The category image goes through the product image pipeline (decoded and written again as three
metadata-free JPEG renditions; the raw upload is never stored), with its own tables because a
`product_images` row belongs to a product. Migration `20261106130000_catalog_category_images`.

- `category_images`: PK `(market_id, id)`; `category_id` FK `(market_id, category_id)` →
  `platform_categories`; `uploader_account_id`; `pixel_width`, `pixel_height` (the largest rendition,
  CHECK 1 to 12 000); `byte_size` of the upload (CHECK > 0); `created_at`. **Unique
  `(market_id, category_id)`**: at most one image per category. Unique `(market_id, id, category_id)`,
  the target of the category's pointer and of the renditions.
- `category_image_renditions`: PK `(market_id, image_id, size_code)`; FK
  `(market_id, image_id, category_id)` → `category_images` `ON DELETE CASCADE`; `size_code` CHECK
  `thumb`, `medium`, `large`; `object_key` CHECK `= 'category-images/' || category_id || '/' ||
  image_id || '/' || size_code` and unique per Market; `sha256` 32 bytes; sizes as above.
- A replace runs in one unit: the guarded update of `platform_categories` clears `image_id` and
  raises the version, the old image row is deleted (its renditions by the cascade), the new one is
  inserted and the pointer set. The files are written before the unit and the old ones deleted after
  the commit; a failed unit removes the new files. The keys sit under `category-images/`, outside the
  product photo sweep's key shape.
- Grants: `SELECT, INSERT, DELETE` on `category_images`; `SELECT, INSERT` on the renditions. No
  `UPDATE`.

### 3.5 Attribute definitions and families (slice 3)

`attribute_definitions` (root): `id`; `code` CA4, **unique `(market_id, code)`**, never updated;
`data_type` CHECK `text`, `long-text`, `integer`, `decimal`, `boolean`, `select`, `multi-select`,
`date`, `measure` (D 3.3; no `image`, no money; `measure` from attributes A3 keeps its unit settings in
the revision's `bounds.measure`, so it adds no column), never updated; `localizable boolean`, never updated; `status`
CHECK `draft`, `active`, `archived` (`draft` from attributes A2: created by an admin, never seen by a
seller; `draft → active` on publish, `draft → archived` on discard; transitions are the use case's,
no trigger yet); `published_revision_id` (same-definition FK, nullable as 3.4, Q-K10; families the same);
`archived_by_request_id uuid` (slice 21; FK `(market_id, id, archived_by_request_id)` →
`attribute_relaxation_requests (market_id, definition_id, id)`, unique `(market_id,
archived_by_request_id)`, CHECK `archived_by_request_id IS NULL OR status = 'archived'`; set once, at
archive); `created_by_kind` CHECK `seed`, `admin`; `version`; `created_at`.

`attribute_definition_revisions` (insert-only): `id`; `definition_id` FK; `revision_no`; `material
boolean NOT NULL` (ADR-0012 d3; set by people, D 2.1); `is_variant_option boolean`; `bounds jsonb`
(object: `maxLength`, `min`, `max`); `names jsonb` (locale → name, CA6); `author_kind` CHECK `seed`,
`admin`; `author_account_id`; `relaxation_request_id uuid` (slice 21: same-definition FK
`(market_id, definition_id, relaxation_request_id)` → `attribute_relaxation_requests (market_id,
definition_id, id)`; unique `(market_id, relaxation_request_id)`: a request is used once; NULL unless
this revision clears `material`); CHECK `NOT is_variant_option OR` the root's type is `select` cannot be expressed
across tables: aggregate (5). Attributes A2 adds the display settings: `help_text jsonb NOT NULL
DEFAULT '{}'` (locale → help text; CHECK an object; length and plain text are the domain's);
`show_on_product_page`, `searchable`, `can_be_filter boolean NOT NULL`; `internal_note text` (admin
only, never claim-checked, never in history; CHECK 1 to 1,000 characters); `position smallint NOT
NULL DEFAULT 0` (CHECK `>= 0`). `created_at`.

`attribute_definition_revision_options` (insert-only): PK `(market_id, revision_id, option_code)`;
`labels jsonb`; `active boolean` (an option is deactivated, never deleted, D 2.1); `position
smallint`; `merged_into text` (attributes A2 column, used by A8: the value this one was merged
into; CHECK code format and not its own code; self-FK `(market_id, revision_id, merged_into)` →
`(market_id, revision_id, option_code)`, `RESTRICT`, so the target is a value of the same
revision).

`attribute_families` (root): `id`; `code` unique per Market; `status`; `published_revision_id`;
`created_by_kind`; `version`; `created_at`. `attribute_family_revisions` (insert-only): `id`;
`family_id`; `revision_no`; `names jsonb` (the feature set's name per locale, `{}` for the seeded
family; attributes A4, `jsonb_typeof = 'object'`); `groups jsonb` (array of `{ groupCode, names?,
attributes: [{ code, required, isVariantOption, level? }] }`; `level` is `required`, `recommended`
or `optional` and `required` is true exactly for the first, both written by the editor of attributes
A4; the Core group `core` comes first and holds the brand and the country of origin), `author_kind`, `author_account_id`, `relaxation_request_id` (same-family FK
`(market_id, family_id, relaxation_request_id)` → `attribute_relaxation_requests (market_id,
family_id, id)`; unique per Market), `created_at`.

`category_age_rules` (core group phase 4, migration `20261210120000_catalog_category_age_rules`): a
minimum buyer age set by an admin on a platform category. `(market_id, category_id, region_code)`
primary key (FK to `platform_categories`, `RESTRICT`); `region_code` is `''` for the whole Market
or an ISO 3166-2 suffix of one region (`^[A-Z0-9]{1,3}$`, checked against the Market's
`address.regions` by the use case); `minimum_age` smallint CHECK in (16, 18, 21); `created_by`,
`created_at`, `updated_by`, `updated_at`; index `(market_id, region_code)`. Grants: SELECT, INSERT,
DELETE and UPDATE of `minimum_age`, `updated_by`, `updated_at` only. Products inherit through the
category and its ancestors (the code walks the tree; no recursive SQL). No revisions: the audit log
(`catalog.platform-category.age-rule-changed`) is the history.

`category_allergen_presets` (diet and allergen DA3 part 5b, migration
`20261222040000_catalog_category_allergen_presets`): the allergens an admin sets on a platform
category as a starting point for its food products. `(market_id, category_id, allergen_code)`
primary key (FK to `platform_categories`, `RESTRICT`); `mark` CHECK in (`contains`,
`may-contain`); `allergen_code` `^[a-z][a-z0-9-]{0,62}$` (checked against the Market's active
allergen list by the use case); `tenant_id`; `created_by`, `created_at`, `updated_by`,
`updated_at`. Grants: SELECT, INSERT, DELETE and UPDATE of `mark`, `updated_by`, `updated_at` only.
The nearest category in the ancestor chain that has a row for a code the Market still offers gives
its preset whole (no merge, no recursive SQL). No revisions: the audit log
(`catalog.platform-category.allergen-preset-changed`) records that a preset changed and the counts
before and after (audit vocabulary has no code list), not which allergens. Sets run serializable.

`category_tax_rules`, `category_tax_rule_revisions` and `category_tax_drafts` (tax section PR 1.3,
ADR-0073 decision 8, migration `20261225186511_catalog_category_tax_rules`): the tax a new product of
a category starts with. The rule is one row per `(market_id, category_id)` with `choice`
(`tax-category`, `seller-chooses`, `parent`), `tax_category_code` (present exactly with
`tax-category`; a code of the Market's list, checked by the use case) and `version`; it is never
deleted ("use the parent" is a choice). Every write inserts a revision with the reason and the
author (insert-only: no grant, and the `reject_mutation` triggers for the owner too). A draft holds a rule change or a move until its two-step code is given; it is
deleted when it is used, replaced or expired (by the next draft of the Market). The counts of
published products per tax category are one `GROUP BY` over the published revisions of the primary
categories asked for. Test `catalog-category-tax-rules.db-spec.ts`.

`product_tax_acceptances` (tax section PR 1.5, ADR-0073 decision 8, migration
`20261225187800_catalog_product_tax_acceptances`): an admin's decision that a product may carry
another tax category than its category gives. Holds the product, the version it was judged on, the
pair (`tax_category_code`, `category_tax_code`), the reason, `source` (`list` or `review`),
`accepted_by` and `accepted_at`. A row ends once (`ended_at`, `ended_by`, `end_kind` `replaced` or
`reopened`) and never changes after that: UPDATE is granted on those three columns only, there is no
DELETE grant, and triggers refuse a delete, a truncate and an update of an ended row for the owner
too. Partial unique index: one open row per product; a write ends only the row it read, so a decision made since is a conflict. Whether a product differs is stored nowhere; the
list resolves the category values in memory and compares. Tests in `catalog-admin-products.db-spec.ts`.

`product_tax_corrections` and `product_tax_correction_items` (tax section PR 1.6, migration
`20261225188100_catalog_product_tax_corrections`): a batch in which an admin corrects the tax
category of up to 200 SELLER products. The batch holds the reason, the SHA-256 `digest` of its
content, who prepared it, `state` (`draft`, `queued`, `running`, `done`), the lease of the worker and
`version`; an item holds the product, its seller, the revision and tax category the admin saw, the
new one, what the category gave (`category_tax_code`, null for none), `state` (`waiting`,
`corrected`, `skipped` with `skip_code`, `failed`), the failed `attempts`, the revision it published and the state of the
seller's mail. What a batch says is written once: UPDATE is granted on the progress columns only.
Triggers, for the owner too: only a `draft` can be deleted and gets or loses items, no batch becomes
one again, what became of an item is written once (its mail columns still move), a `done` batch never
changes, and neither table is truncated. The next prepared batch removes the admin's earlier draft and the
drafts nobody can confirm any more (partial index on the drafts); the worker's queue is a partial
index that leaves drafts and done batches out. The source of an acceptance gains
`correction`. Test `catalog-product-tax-corrections.db-spec.ts`.

`product_links` (related products phase 5, migration `20261222165000_catalog_product_links`): the
related products an admin picked for a PLATFORM product's page. `(market_id, product_id,
linked_product_id)` is the key; `(market_id, product_id, position)` is unique and `position` is 0
to 11 (CHECK), so a list holds at most 12 links by construction; `product_id <> linked_product_id`
(CHECK); both ids are foreign keys to `products (market_id, id)`, so a link never crosses Markets;
an index on `(market_id, linked_product_id)` serves the second key. `tenant_id`, `created_by`,
`created_at`. The app role has SELECT, INSERT and DELETE only: a list is replaced as a whole under
serializable isolation. Rows are never deleted when a linked product stops being published; the
buyer read skips them. Audit `catalog.product.links-changed` holds counts only.

`category_attribute_links` (root, attributes A4, categories C8): `(market_id, category_id)` primary
key (one link per platform category, FK `RESTRICT`); `published_revision_id` (same-category FK to
the revision); `version`; `created_at`. `category_attribute_link_revisions` (insert-only, the
`reject_mutation` triggers): `id`; `category_id`; `revision_no` unique per category; `family_id`
(nullable, FK to `attribute_families`; null means the category takes its parent's feature set);
`filters jsonb` (array of attribute codes in the order buyers see them, at most 20, CHECK
`jsonb_typeof = 'array'`); `author_account_id`; `created_at` (the revision's own time). The use case
resolves inheritance (the nearest category up the tree that holds a feature set; the filters of
every category from the root down, a code once) and checks that each filter is an active,
filterable definition; the table stores only what an admin set. Two rules stay in the
application, not the database: a link may only be written for an `active` category and an `active`
feature set (`categoryStatus` and the feature-set read), and a filter code has no foreign key. A
definition archived or switched off as a filter after the save therefore leaves a code in the saved
list; the read (`category-attribute-links.get`) drops such codes from what buyers get and keeps them
in the category's own list until an admin saves again. The `names` and `groups` documents of a family
revision and the `filters` of a link are bounded by the use case (counts and text lengths), the
database only checks their JSON type and, for `filters`, the count. Grants: `SELECT, INSERT` on both,
`UPDATE (published_revision_id, version)` on the root.

**Products missing required details (attributes plan A4, decision ت۷).** A feature set can gain a
required attribute after products were approved under it. Those products stay on sale; the report
`catalog.products-missing-details-list` (admin, `catalog.attribute.view`) finds them without a new
table or SQL beyond one keyset read of published products by id (`PrismaProductDetailsGapReader`):
the use case judges each product's published `attribute_values` against the current published
schema of its `family_code` with the same `validateAttributeValues` a submit uses, and keeps the
`attribute.required` issues. One call reads at most 2000 products and returns `nextAfterId`; a
feature set that cannot be read (unknown, archived, naming a missing attribute) is named in the
answer and its products are not judged. The next submit of such a product is refused by that same
rule (`attribute.required`).

**Two-person backstop triggers (Hassan M2; slice 21; SQL in 5.1; measured).** All `SECURITY
INVOKER`, fixed `search_path`, schema-qualified, through one helper
`catalog.relaxation_confirmed(market, request, definition, kind)` (a `STABLE` SQL function, no grant):
- `attribute_definition_revisions_relaxation` (`BEFORE INSERT`): when the definition's current
  revision has `material = true` and the new one `false`, `relaxation_request_id` must name a
  `confirmed` `clear-material` request of this definition, and `author_account_id` must be its
  confirmer (`23514`); any other revision with a request id is refused. A definition still in
  `draft` is exempt (never shown to sellers); `attribute_definitions_guard` keeps a definition
  from moving back into `draft` or out of `archived`, and its published pointer from moving to an
  older revision, so the exemption cannot be reused (A2 reviews, 2026-11-02).
- `attribute_definitions_archive_relaxation` (`BEFORE UPDATE OF status, archived_by_request_id`):
  `active → archived` of a definition whose current revision is `material` needs
  `archived_by_request_id` naming a `confirmed` `archive` request of this definition (`23514`);
  `archived_by_request_id` changes only at that transition (`23001`).
- `attribute_family_revisions_relaxation` (`BEFORE INSERT`): compares the attribute codes of the
  family's current revision with the new one (`jsonb_array_elements`, codes resolved through the
  unique `(market_id, code)`); when a removed code is a `material` definition,
  `relaxation_request_id` must name a `confirmed` `remove-from-family` request for that definition
  and this family (the FK binds the family; `23514`). One material removal per revision (`23514`
  otherwise: the admin removes them one by one, each with its own request).
The use case remains the control (D 8.2); the triggers make the rule hold for a script or a bug.

The schema reference a product revision records (D 3.3 rule 1) is `family_revision_id` plus
`definition_revision_ids uuid[]` (3.9): ids of insert-only rows, so the schema a revision was
validated against can always be rebuilt.

### 3.6 `product_working_copies` (slice 4; D 2.3 M-2)

PK `(market_id, product_id)` (C7, 1:1); FK to `products`, `ON DELETE CASCADE` (C8: no meaning
without the product; deleted explicitly when a draft is discarded, 10.1); `content jsonb NOT NULL` CHECK object
(the incomplete draft: texts, attribute values, variant drafts naming registry ids, category ids, tax
category, image ids with alt text); `content_schema_version smallint`; `base_revision_id uuid` (the
published revision it was started from; FK same product); `last_saved_at`; `last_saved_by_account_id`.

Why `jsonb`: OFR-04 allows an incomplete draft, nothing queries inside it, and a submit validates and
freezes it into rows (3.9 to 3.11). The claim-text rule "no claim word is ever stored, not even in a
draft" (D 6.1) is the save use case's; the database cannot check it. AI suggestions are a separate
table purged with the draft (3.20). Grants `SELECT, INSERT, UPDATE, DELETE` (discard and prune, 10.1).
Index `product_working_copies_market_id_last_saved_at_idx` `(market_id, last_saved_at, product_id)`:
the prune job's range (A22); the seller list's "removed on" date (from day 166) reads `last_saved_at`
through the PK.

### 3.7 `product_revisions` (slice 4; V1)

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK |
| `product_id` | `uuid` | no | FK `(market_id, product_id)` → `products`, RESTRICT |
| `revision_no` | `integer` | no | CHECK `>= 1`. Unique `(market_id, product_id, revision_no)` |
| `revision_kind` | `text` | no | CHECK `submission`, `revert`, `tax-override`, `category-override` (D 4.2 rows 1 and 6, D 4.3; `category-override` from C5a, 3.33) |
| `base_revision_id` | `uuid` | yes | The published revision it was built on; same-product FK. CHECK `revision_kind <> 'tax-override' OR base_revision_id IS NOT NULL`: a tax override is always the published revision with one field changed (D 4.3, Hassan 1a). CHECK `product_revisions_category_override_base_check` `revision_kind <> 'category-override' OR base_revision_id IS NOT NULL`: a category override is the published revision with its platform categories changed (C5a, 3.33) |
| `reverted_from_revision_id` | `uuid` | yes | Same-product FK. CHECK `(revision_kind = 'revert') = (reverted_from_revision_id IS NOT NULL)` |
| `type_code` | `text` | no | V9. The type the revision was frozen with (D M-9); backfilled from `products.type_code` (every product is still of its creation type), then NOT NULL; CHECK the CA4 pattern `^[a-z][a-z0-9_-]{0,63}$`. Insert-only like every column here (`product_revisions_no_update_delete`). Readers of a revision's content take the handler from here |
| `family_revision_id` | `uuid` | no | Schema ref (3.5) |
| `definition_revision_ids` | `uuid[]` | no | Schema ref |
| `tax_category_code` | `text` | no | CA4 (Market list; ADR-0007 d5, D 2.3 M-6) |
| `tax_reason` | `text` | yes | Tax PR 1.4 (ADR-0073 d8): the author's reason for a tax category other than the category's. CHECK 10 to 500 characters. Never copied to events, audit or logs |
| `tax_default_choice` | `text` | yes | What the main category gave at submit. CHECK `tax-category`, `seller-chooses`; null = not recorded (rows before tax PR 1.4, never backfilled) |
| `tax_default_code` | `text` | yes | CA4 pattern. CHECK present exactly when `tax_default_choice` is `tax-category` |
| `attribute_values` | `jsonb` | no | Object; code → value or locale → value (CA6). Material-change detection compares two revisions in code (D 5.7); no index |
| `field_provenance` | `jsonb` | yes | Per field `typed`, `ai-unchanged`, `ai-edited` (D 13.1), server-built; object; no text |
| `sensitive` | `boolean` | no | Classification at submit (D 4.3) |
| `sensitive_reasons` | `text[]` | no | CHECK `<@ ARRAY['platform-categories','tax-category','name','primary-image','image-added-or-replaced','variant-removed','never-published','approval-required','axis-added']` (D 9.2a codes); CHECK `sensitive OR cardinality(sensitive_reasons) = 0` |
| `content_schema_version` | `smallint` | no | |
| `content_hash` | `text` | no | `ContentHash` over the frozen content (ADR-0009). Plain SHA-256 is enough: the content is public business content, not personal (ADR-0009 d6 applies to personal fields). CHECK `content_hash ~ '^sha256:[0-9a-f]{64}$'` (`ContentHash`, `docs/design/domain/platform-audit.md` 6.3; replaces the length 1 to 128 placeholder; the plain kind only, as this row says; signed off by Mojtaba 2026-10-08) |
| `author_kind` | `text` | no | CHECK `seller`, `admin` |
| `author_account_id` | `uuid` | no | C4 |
| `acting_admin_account_id` | `uuid` | yes | Acting-as (IMP-06); CHECK `acting_admin_account_id IS NULL OR author_kind = 'seller'` |
| `submitted_at` | `timestamptz(6)` | no | |

- CHECK `revision_kind <> 'tax-override' OR author_kind = 'admin'`.
- CHECK `product_revisions_category_override_author_check`: `revision_kind <> 'category-override' OR author_kind = 'admin'` (C5a, 3.33).
- Unique `(market_id, id)`, `(market_id, product_id, id)` (pointer and child target).
- Insert-only (CA3). Status is derived, as CE-data 3.5: **pending** = `products.pending_revision_id`;
  **published** = `products.published_revision_id`; **changes-needed**, **superseded while pending**
  = the decision row (3.12); **superseded after publication** = a `published` decision whose revision
  is no longer the pointer. Moving the pointer writes one decision row and one root update.

### 3.8 `product_revision_texts` (slice 4)

PK `(market_id, revision_id, locale)`; FK to `product_revisions`; `name text NOT NULL` (1 to 200);
`short_description text` (≤ 500), `description text` (≤ 10,000), all CA5. Insert-only. Completeness
(default locale required, others optional, D 4.2 row 1) is the aggregate's.

Read by: the list pages and `offerListings` names (PK probe per revision and locale, A2, A5, A6); the
OFR-03 and admin searches (trigram index, A13); the rescan (keyset by `revision_id` over published
revisions, A14).

### 3.9 `product_revision_categories` (slice 4)

PK `(market_id, revision_id, category_id)`; FK to `product_revisions`; FK `(market_id, category_id)` →
`platform_categories` (a revision names only platform categories of its Market, never a shelf: AC 11);
`position smallint` (order as entered); `is_primary boolean` NOT NULL default `false` (C2): the revision's
primary category, **partial unique `product_revision_categories_market_id_revision_id_primary_key`
`(market_id, revision_id) WHERE is_primary`** (at most one; "exactly one" and "at most 3 categories"
are domain rules, C5). The migration marked the lowest-position row of every existing revision, with the
insert-only guard switched off and on again inside it; new revisions mark their first category until C5
lets the admin choose. Insert-only. CHECK "≥ 1 per revision" is cross-row: aggregate.

**Index `(market_id, category_id, revision_id)`**: the category re-ask and the impact count (A9,
A10), joined to `products` by the published-revision partial unique. Old revisions stay in it (about
4 rows per product at the ceiling); measured below the read target (11).

### 3.10 `product_revision_variants` (slice 4)

PK `(market_id, revision_id, variant_id)`; `product_id`; FK `(market_id, product_id, revision_id)` →
`product_revisions (market_id, product_id, id)` and FK `(market_id, product_id, variant_id)` →
`product_variants (market_id, product_id, id)`: **a revision can name only variants of its own
product** (CE4; the database half of D 4.2's `variant.unknown`). `position smallint`; `option_key
text` = the canonical string of the option values (`size=l;colour=red`, built by the handler),
**unique `(market_id, revision_id, option_key)`** (the combination is unique within the product, D
3.2); `option_values jsonb`; `labels jsonb` (locale → label). Insert-only.

**Trigger `product_revision_variants_not_retired`** (BEFORE INSERT): refuses a variant whose registry
state is `retired` (measured). With 3.2's guard, no new revision, revert included, can carry a
retired id (D 4.2 row 6; D 17.1 item 2).

`option_key` is also the Import update key's variant part (D 14, 17.1 item 10): (seller,
`sellerSku`) finds the Offer, the option values find the variant of the product's working copy or
published revision. **There is no per-variant SKU column** (Hadi; D 2.1).

**Net quantity** (core group phase 2, migrations `20261210050000_catalog_variant_net_quantity` and
`20261210050100_catalog_variant_net_quantity_validate`): `net_quantity_amount numeric(10,3)` and
`net_quantity_unit text`, both NULL or both set (CHECK `product_revision_variants_net_quantity_check`:
amount > 0 and ≤ 1,000,000, unit in `g`, `kg`, `ml`, `l`, `each`, a whole amount for `each`). The
check is added NOT VALID and validated in the second migration, so the scan does not hold the
ACCESS EXCLUSIVE lock of ADD COLUMN. Rows stored before are NULL and never rewritten; the value joins
the content hash only when set. No index (nothing filters on it yet); no grant change.

### 3.11 `product_revision_images` (slice 13)

PK `(market_id, revision_id, position)`; FK to the revision; `image_id` with FK `(market_id,
image_id, product_id)` → `product_images (market_id, id, product_id)` (an image of the same product,
D 2.1 `ProductImage` invariant; `product_id` copied and bound by the revision FK as in 3.10);
`alt_text jsonb` (locale → text, CA6). Unique `(market_id, revision_id, image_id)`. Insert-only.
Position 1 is the primary image. Index `(market_id, image_id)` for "which revisions use this image"
(takedown, master retention, A18).

### 3.12 `product_revision_decisions` (slice 4; checks slice 10; V4)

| Column | Type | Null | Notes |
|---|---|---|---|
| `revision_id` | `uuid` | no | PK `(market_id, revision_id)`: one terminal outcome per revision. FK to `product_revisions` |
| `outcome` | `text` | no | CHECK `published`, `changes-requested`, `superseded` |
| `publish_kind` | `text` | yes | CHECK `reviewed`, `auto`, `admin-authored` (PLATFORM by admin, tax override; D 4.3). CHECK `(outcome = 'published') = (publish_kind IS NOT NULL)` |
| `approval_required_read` | `boolean` | yes | The CAT-36 value read in the unit (D 4.2 row 4 `autoPublished`). CHECK `(publish_kind = 'auto') = (approval_required_read IS NOT NULL)` |
| `superseded_cause` | `text` | yes | CHECK `resubmitted`, `withdrawn`, `promoted`, `matched`; CHECK `(outcome = 'superseded') = (superseded_cause IS NOT NULL)` |
| `reason_code` | `text` | yes | Market `reviewReasons` (CA4). CHECK `(outcome = 'changes-requested') = (reason_code IS NOT NULL)` |
| `reason_text` | `text` | yes | The reviewer's optional words, clear (Hassan, D 19.2 item 11), ≤ 2,000, CA5. CHECK `reason_text IS NULL OR outcome = 'changes-requested'`. Never copied to events, audit or logs (VER-13) |
| `tax_reason` | `text` | yes | Tax PR 1.4: why the reviewer accepted a tax category other than the category's. CHECK 10 to 500 characters; CHECK `tax_reason IS NULL OR outcome = 'published'`. Never copied to events, audit or logs |
| `required_checks` | `text[]` | no | The checks the server derived for this revision (D 8.3a), CA4 codes each |
| `confirmed_checks` | `text[]` | no | The checks the reviewer confirmed (`checksConfirmed`) |
| `decided_by_kind` | `text` | no | CHECK `admin`, `seller` (a seller's resubmit or withdraw supersedes), `system` (auto-publish) |
| `decided_by_account_id` | `uuid` | yes | C4. CHECK `(decided_by_kind = 'system') = (decided_by_account_id IS NULL)` |
| `product_version` | `integer` | no | The product version the decision named (D 4.2 row 3) |
| `decided_at` | `timestamptz(6)` | no | |

- **CHECK `product_revision_decisions_checks_check`: `publish_kind IS DISTINCT FROM 'reviewed' OR
  required_checks <@ confirmed_checks`** (D 8.3a, Reza 7.6, Hassan H1): a reviewed publish without
  every required check cannot be stored, whatever the application does. The required set is
  server-derived (D 8.3a) and the database cannot recompute it; it holds the two sets together on the
  insert-only row. Codes, reviewer and instant are the row's ("stored on the decision").
- CHECK `cardinality(confirmed_checks) = 0 OR publish_kind = 'reviewed'`: checks are a human's
  statement on a review, never on an auto-publish (R2).
- Insert-only (CA3). Columns `required_checks`, `confirmed_checks` are created in slice 4 (empty
  arrays until slice 10 fills them), so slice 10 alters no insert-only table.

### 3.13 `offers` (slice 7; shelf column slice 23)

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK; never reused (a deleted row stays) |
| `seller_id` | `uuid` | no | C4. **Never updated** (no column grant; D 2.1, PRC 2.3) |
| `product_id` | `uuid` | no | FK `(market_id, product_id)` → `products`. Updated only by CAT-45 match (the Offer moves, D 4.5) |
| `seller_sku` | `text COLLATE "C"` | no | One per Offer (D 17.1 item 10). CHECK 1 to 64, no whitespace or control character (`^[!-~]+$` widened per Market later if needed) |
| `condition_code` | `text` | no | CA4 (Market `conditions`) |
| `description` | `jsonb` | no | Locale → text (CA6), object; claim-checked in the use case |
| `handling` | `text` | yes | CHECK `SEALED_ORIGINAL`, `REPACKED`, `PREPARED`, `FRESH`. NULL in a draft; CHECK `status IN ('draft', 'deleted') OR handling IS NOT NULL` (D 4.4: handling present at submit) |
| `attestation_recorded_at`, `attestation_account_id` | `timestamptz(6)`, `uuid` | yes | Both or neither (CHECK). Written only by `own-offer.record-attestation` (D 2.1, B1) |
| `shelf_category_id` | `uuid` | yes | Slice 23. FK `(market_id, shelf_category_id, seller_id)` → `seller_categories (market_id, id, seller_id)`: **the shelf belongs to the Offer's seller** (CE4; AC 35; measured) |
| `status` | `text` | no | CHECK `draft`, `pending-first-publish`, `changes-needed`, `published`, `deleted` |
| `off_sale_type_not_allowed`, `off_sale_product_retired`, `off_sale_product_paused`, `off_sale_product_not_listed`, `off_sale_tag_suspended`, `off_sale_description_claim_text` | `boolean` | no | The stored causes (D 2.3 M-5, 6.4). Booleans, not an array: each is a plain column in Prisma, a CHECK and an index predicate can name it, and adding a cause later is an `ADD COLUMN` plus a CHECK swap (8.2) |
| `listed` | `boolean` | no | **CHECK `offers_listed_check`: `listed = (status = 'published' AND NOT (<any cause>))`** (measured). Stored so a partial index and one-row reads can use it; it cannot disagree with the causes. The domain rule also needs "product published" (D 4.4): held by the transitions (5) |
| `submitted_at` | `timestamptz(6)` | yes | Last submit for review; queue sort. CHECK `status <> 'pending-first-publish' OR submitted_at IS NOT NULL` |
| `first_published_at` | `timestamptz(6)` | yes | |
| `deleted_at` | `timestamptz(6)` | yes | CHECK `(status = 'deleted') = (deleted_at IS NOT NULL)` |
| `version`, `created_at` | | no | CA1 |

- **Partial unique `(market_id, seller_id, product_id) WHERE status <> 'deleted'`**: one non-deleted
  Offer per (Market, seller, product), drafts included (OFR-02, AC 2; measured). The insert's `P2002`
  maps to `offer.exists-for-product`; never read-then-insert.
- **Partial unique `(market_id, seller_id, seller_sku) WHERE status <> 'deleted'`** (CAT-10, AC 2).
- Unique `(market_id, id)` and `(market_id, id, seller_id)` (target of the tag FK, 3.15).
- Index `(market_id, product_id, id) WHERE status <> 'deleted'`: the fan-out keyset and M1 marking
  (A7), the Offers tab (A12) and the match guard.
- Partial `(market_id, submitted_at, id) WHERE status = 'pending-first-publish'`: the
  first-publication half of the review queue (A6).
- "A SELLER product accepts an Offer only from its owner" (CAT-40) is not a constraint: the product's
  owner can change at promotion, after which other sellers may sell it. Aggregate (5).

### 3.14 `offer_history` (slice 7; V4)

`id` PK; `offer_id` FK; `offer_version integer` (the version after the change), **unique
`(market_id, offer_id, offer_version)`**; `change_kind` CHECK `created`, `edited`, `submitted`,
`publication-approved`, `changes-requested`, `published`, `handling-changed`,
`attestation-recorded`, `attestation-withdrawn`, `causes-changed`, `moved`, `shelf-cleared`,
`deleted`; `changed_fields text[]` (field ids of D 6.2, no values); snapshot after the change:
`product_id`, `status`, `seller_sku`, `condition_code`, `description jsonb`, `handling`,
`attestation_recorded boolean`, `shelf_category_id`, `listed`, `off_sale_causes text[]` (CHECK
`<@` the five cause codes); `actor_kind` CHECK `seller`, `admin`, `system`; `actor_account_id` (NULL iff
system); `acting_admin_account_id`; `occurred_at`. Index `(market_id, offer_id, occurred_at)` for the
history read. Insert-only (CA3), except that the rows of a purged seller's Offers are deleted (10.1). A
tag-only change has no row here: it has one in 3.16.

### 3.15 `offer_tags` (slice 8; selection indexes slice 12)

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK. A removed tag keeps its row; re-adding is a new row (D 5.3) |
| `offer_id`, `seller_id` | `uuid` | no | FK `(market_id, offer_id, seller_id)` → `offers (market_id, id, seller_id)`: the copy of the seller is the Offer's (CE4), so selection by (seller, type) needs no join. Never updated |
| `type_code` | `text` | no | CA4. Never updated |
| `status` | `text` | no | CHECK `pending-publish`, `active`, `rechecking`, `suspended`, `removed` (D 5.3, D 17.1 item 12a). `pending-publish`: requested at the first submit of a never-published product, re-asked at publish into `active`, `suspended` or `removed` |
| `basis` | `text` | yes | CHECK `SELLER`, `MANUFACTURER` (CD 4.1 `ClaimDecision.basis`) |
| `certificate_kind` | `text` | yes | CHECK `seller`, `manufacturer` |
| `certificate_id`, `certificate_version_id`, `issuer_id`, `type_revision_id`, `policy_revision_id` | `uuid` | yes | The copy (D 5.4, ADR-0028 d2, d11); C4, no FK. `policy_revision_id` NULL = the type default |
| `valid_until` | `timestamptz(6)` | yes | |
| `badge_data` | `jsonb` | yes | CD 4.5 `BadgeData`, object. **CHECK `offer_tags_badge_data_check`: `badge_data IS NULL OR status = 'active'`** (D 5.3: no badge while `pending-publish`, `rechecking` or `suspended`; measured) |
| `copy_revision_id` | `uuid` | yes | The product revision the decision named (D 17.1 item 3; B3). FK `(market_id, copy_revision_id)` → `product_revisions` |
| `copy_revision_published` | `boolean` | no | True when that revision was the product's published revision at the decision (D 5.1a point 5). The handler indexes below carry it in their predicate, so tags on a never-published product's frozen revision are excluded without a join |
| `inputs_hash` | `bytea` | yes | SHA-256 of the canonical inputs it was decided on (D 5.4); CHECK `octet_length = 32`. Not keyed: no personal input |
| `last_reason_code` | `text` | yes | The last `ClaimReason` (CUX 3.7 enum), CA4 pattern |
| `last_change_cause` | `text` | yes | The entry path or event of the last status change (closed list of 3.16) |
| `evaluated_at` | `timestamptz(6)` | no | Last ask; the reconciliation order (D 5.6) |
| `status_changed_at` | `timestamptz(6)` | no | |
| `change_seq` | `integer` | no | CHECK `>= 1`. 1 at insert; raised by exactly one with every change of `status` or of the claim copy (`basis`, `certificate_kind`, `certificate_id`, `certificate_version_id`, `issuer_id`, `type_revision_id`, `policy_revision_id`, `valid_until`, `copy_revision_id`) and unchanged otherwise (trigger `offer_tags_change_seq`, `23514`; slice 8 review: Mojtaba F1, Hassan M4). Names the history row of the current status and copy (below); the repository's update of a tag is conditional on the `change_seq` it read (F2) |
| `removed_at`, `removed_by_kind`, `removed_by_account_id` | | yes | CHECK `(status = 'removed') = (removed_at IS NOT NULL)`; kind CHECK `seller`, `system`; `(removed_by_kind = 'seller') = (removed_by_account_id IS NOT NULL)` (F4) |
| `created_at` | `timestamptz(6)` | no | |

- **CHECK `offer_tags_active_copy_check`**: `status <> 'active' OR (basis, certificate_kind,
  certificate_id, certificate_version_id, type_revision_id, copy_revision_id, inputs_hash, badge_data)
  all NOT NULL`. An `active` row without a full copy cannot exist (measured shape). `issuer_id` and
  `valid_until` are deliberately not in the list (Hassan L4): certification allows both to be NULL on
  an approved certificate (`issuer_id` NULL for a type without a registry, CE-data 3.5;
  `expiry_boundary_at` NULL when the submission has no expiry date, CE-data 3.6), so requiring them
  would refuse valid tags. Whether a type needs an issuer or an expiry is certification's rule,
  enforced in `evaluateClaims`.
- **CHECK `offer_tags_published_copy_check`** (Hassan M1): `status IN ('pending-publish', 'removed')
  OR copy_revision_published`. A tag that is `active`, `rechecking` or `suspended` always names a
  revision that was published at its decision, so the selection indexes below (predicate
  `copy_revision_published`) can never miss a live tag (measured).
- **CHECK `offer_tags_pending_publish_check`** (D 17.1 item 12a): `status <> 'pending-publish' OR
  (copy_revision_id IS NOT NULL AND NOT copy_revision_published AND badge_data IS NULL)`. A
  `pending-publish` tag names the frozen submitted revision, which is never the published one; so
  every selection index below (predicate `copy_revision_published`) excludes it **structurally**, and
  the D 5.5 handlers cannot reach it. The publish unit moves it to `active` (badge data and
  `copy_revision_published = true` set in the same `UPDATE`), `suspended` or `removed`.
- **Partial unique `(market_id, offer_id, type_code) WHERE status <> 'removed'`**: one non-removed
  tag per (Offer, type) (D 17.1). Also the "tags of these Offers" path of `offerListings`, M1 marking
  and settling (A2, A7).
- Selection indexes of D 5.5 (slice 12), each partial `WHERE status <> 'removed' AND
  copy_revision_published` (D 5.1a point 5; Hassan B3), each ending in `offer_id` so the handler's
  keyset page (`offer_id > $c GROUP BY offer_id ORDER BY offer_id LIMIT n`) reads the index in
  order with no Sort (Mojtaba B1, PR #398; plan tested):
  - `offer_tags_market_id_certificate_id_idx` `(market_id, certificate_id, offer_id)` — copy
    names that certificate (seller or manufacturer): expired, revoked;
  - `offer_tags_market_id_certificate_version_id_idx` `(market_id, certificate_version_id,
    offer_id)` — copy names that submission (issuer confirmed);
  - `offer_tags_market_id_seller_id_offer_id_idx` `(market_id, seller_id, offer_id)` — seller
    certification approved (every live tag of the seller, see the as-built note of 8.1);
  - with their handlers' slice, not in migration 10 (no query uses them yet; Mojtaba follow-up 1):
    `(market_id, issuer_id, offer_id)` — issuer derecognised (ADR-0028 d11); and
    `(market_id, type_code, offer_id) WHERE status IN ('suspended', 'rechecking') AND
    copy_revision_published` — manufacturer approved or coverage widened (D 5.5 note); and the
    claim-policy re-ask of a whole type uses `(market_id, type_code, offer_id)` with `status <>
    'removed'` (the same index without the status narrowing: one index
    `offer_tags_market_id_type_code_open_idx`, the suspended subset is a filter over it at the
    measured volumes; Q-K5 accepted: a partial index only if suspended plus rechecking tags pass 5%).
  - Reconciliation (D 5.6): `(market_id, evaluated_at, id) WHERE status NOT IN ('removed',
    'pending-publish')` (D 17.1 item 12a: reconciliation skips `pending-publish`; the query repeats
    the predicate literally so the partial index matches). The daily run reads every other tag; it **joins** `product_revision_decisions` for `copy_revision_id` with
    `outcome = 'published'` instead of trusting `copy_revision_published`, so a wrong flag is repaired
    within a day (5).
- **Every change of status or copy has its history row** (Hassan, info; slice 8; SQL in 5.1;
  measured; widened to the copy in the slice 8 review, Mojtaba F1, Hassan M4). Constraint trigger
  `offer_tags_history_present` (`AFTER INSERT OR UPDATE OF` the status and copy columns,
  `DEFERRABLE INITIALLY DEFERRED`): at commit, a row of `offer_tag_history` with this `tag_id`,
  `change_seq`, `to_status` and the copy columns it holds equal to the tag's must exist, else
  `23001`. I chose a check over a trigger that
  **writes** the history row: the row's `entry_path`, actor, reason and cause event are known only to
  the use case (D 5.4), and a database-written row would hold a guess. Cost measured: +230 ms at
  commit for 11,242 tags (about 20 µs a tag; ≈ 1 s at the 50,000 bound of Q-K4); single-tag units
  under 1 ms.
- Column grant `UPDATE` excludes `id`, `offer_id`, `seller_id`, `type_code`, `created_at` (7).
- Hot table: the reconciliation rewrites `evaluated_at` of every tag daily and M1 rewrites `status`;
  both are non-HOT (indexed columns). Proposed per-table autovacuum: `autovacuum_vacuum_scale_factor =
  0.05`, `autovacuum_analyze_scale_factor = 0.05` (a `ALTER TABLE … SET (…)` in migration 8).

### 3.16 `offer_tag_history` (slice 8; V4; the ADR-0028 d5 entry-path record)

`id` PK; `tag_id` with FK `(market_id, tag_id, offer_id, type_code)` → `offer_tags (market_id, id,
offer_id, type_code)` (F3); `offer_id`; `type_code`; `from_status` (nullable, the 3.15 list; CHECK
`(from_status IS NULL) = (change_seq = 1)`, F4) and `to_status` (one row per change of status or
copy: a basis switch or a new certificate version is `active` → `active`); the copy after the
change (`basis`, `certificate_kind`, `certificate_id`, `certificate_version_id`, `issuer_id`,
`policy_revision_id`, `copy_revision_id`); `reason_code`; **`entry_path`** CHECK closed list of D
5.4: `offer-create`, `offer-edit`, `handling-change`, `attestation-change`, `tag-add`,
`revision-submit`, `revision-publish`, `revision-revert`, `category-change`, `match`, `promotion`,
`offer-reactivated`, `tax-category-override`, `import-row`, `certification-event`, `reconciliation`,
`seller-remove`, `seller-remove-suspended`, `offer-delete`, `product-withdrawn`, `product-retired`;
`change_seq integer` (the tag's `change_seq` after the change; **unique `(market_id, tag_id,
change_seq)`**, the target of the presence check of 3.15); `cause_event_id uuid` (the consumed event,
for handler rows); `actor_kind` CHECK `seller`, `admin`,
`system`; `actor_account_id` (NULL iff system); `acting_admin_account_id`; `occurred_at`; the copy's
`type_revision_id` and `valid_until` (migration 9). CHECK `offer_tag_history_type_revision_check`
(`basis IS NULL OR type_revision_id IS NOT NULL`, migration 10) is **permanently `NOT VALID`**: the
table is insert-only, so rows written before migration 9 can never be fixed, and the constraint
only guards new rows; never run `VALIDATE CONSTRAINT` on it (Mojtaba follow-ups 7, 9, PR #398).

One row per **status or basis change** (not per kept re-ask; a kept re-ask only updates
`evaluated_at`). With the `platform.audit_log` row of D 11.3 written in the same unit, every tag
change says which entry path made it. Index `(market_id, offer_id, occurred_at)`. Insert-only.

### 3.17 `offer_publication_decisions` (slice 10)

`id` PK; `offer_id` FK; `offer_version` (the version the request named), unique `(market_id,
offer_id, offer_version)`; `outcome` CHECK `approved`, `changes-requested`; `reason_code`,
`reason_text` (as 3.12); `required_checks`, `confirmed_checks text[]` with CHECK `outcome <>
'approved' OR required_checks <@ confirmed_checks` (D 8.3a); `decided_by_account_id NOT NULL`;
`decided_at`. Insert-only.

### 3.18 `tag_reevaluation_requests` (slice 11)

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK |
| `market_id` | `varchar(8)` | no | CHECK format; unique `(market_id, id)`; every statement carries it |
| `tenant_id` | `text` | no | CHECK format (ADR-0001 seam) |
| `kind` | `text` | no | CHECK `revision-published`, `category-changed`, `certification-event`, `types-reallowed` |
| `product_id` | `uuid` | yes | For `revision-published`. CHECK `(kind = 'revision-published') = (product_id IS NOT NULL)` |
| `product_revision_id` | `uuid` | yes | Same nullability as `product_id`; FK same product |
| `source_event_id` | `uuid` | yes | The event that created it (category, certification, sellers); NULL for a publish |
| `state` | `text` | no | CHECK `pending`, `settled`, `superseded` |
| `cursor_offer_id` | `uuid` | yes | Keyset position (Offer id) for a resumable run |
| `counts` | `jsonb` | no | `asked`, `kept`, `switched`, `suspended`, `restored`, `unavailable` (metric, D 5.6; 19.2 item 5) |
| `created_at`, `settled_at` | `timestamptz(6)` | | |

- **Partial unique `(market_id, product_id) WHERE state = 'pending' AND kind = 'revision-published'`**:
  a newer publish supersedes the older request in its unit (update then insert), so one pending request
  per product (D 5.4).
- Unique `(market_id, product_revision_id) WHERE kind = 'revision-published'`: a request for a
  revision is written once (idempotent publish handler). A category move, merge or archive
  (categories C4a, migration `20261105200000_catalog_tag_request_reopen`) reopens that one row
  instead, with the product row locked first: `pending`, no cursor, zero counts, `settled_at` NULL
  and a `created_at` strictly after the stored one. The job's cursor update and close match the
  `created_at` the run read, so a run already under way never moves or closes the reopened request.
- Unique `(market_id, source_event_id, cause) NULLS NOT DISTINCT` where `source_event_id` is not
  NULL: one request per consumed event and cause (certification slice 14; was one per event). A
  manufacturer certificate's coverage change writes two from one event (Hassan M2).
- `cause` (slices 12 and 14, closed CHECK): the four seller-certificate causes,
  `claim-policy-changed`, `product-certification-approved` and
  `product-certification-coverage-changed` (subject: the type id), and
  `product-certification-coverage-recheck` (subject: the manufacturer certificate id; selects the
  tags by `certificate_id` and marks them `rechecking` first, an ending cause).
  Certification slice 15 adds `product-certification-suspended`, `-revoked` and `-expired`
  (subject: the manufacturer certificate id; ending causes, selected and marked as the recheck
  cause; migration `20261018210000_catalog_product_certification_endings`).
- Claim index `(market_id, created_at, id) WHERE state = 'pending'`. The job runs under its scheduler
  lock (PM8) per Market, so no `SKIP LOCKED` is needed; requests are taken in order.
- Grants `SELECT, INSERT, UPDATE (state, cursor_offer_id, counts, settled_at, created_at)` (`created_at`
  since C4a); purge of settled rows
  after 30 days (10.3).

### 3.19 `product_images`, `product_image_renditions` (slice 13; D 10, D 17.1 item 1)

`product_images` (root):

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK |
| `product_id` | `uuid` | no | FK to `products`. Unique `(market_id, id, product_id)` (target of 3.11) |
| `uploader_kind`, `uploader_account_id` | `text`, `uuid` | no | CHECK `seller`, `admin` |
| `state` | `text` | no | CHECK `received`, `scanning`, `clean`, `refused`, `public`, `taken-down` (D 10.3; `public → clean` allowed) |
| `refusal_code` | `text` | yes | Closed `file.*` list (CD 3.8 plus `file.too-many-pixels`); CHECK `(state = 'refused') = (refusal_code IS NOT NULL)` |
| `raw_object_key` | `text` | yes | The raw upload in the intake area. **Kept until the object delete is confirmed** (Hassan M3): CHECK `product_images_raw_intake_check` `state NOT IN ('received', 'scanning') OR raw_object_key IS NOT NULL`; CHECK `product_images_raw_key_check` `state IN ('received', 'scanning', 'clean', 'refused') OR raw_object_key IS NULL`, so an image never becomes `public` while its raw upload may still exist. The intake unit ends in `clean` or `refused` with the key kept; after commit the object is deleted; a second unit clears the key once storage confirms (success or not-found). No column keeps an original |
| `master_object_key` | `text` | yes | The metadata-free master (M2). CHECK `state NOT IN ('clean', 'public', 'taken-down') OR master_object_key IS NOT NULL`; **CHECK `product_images_master_prefix_check`: `master_object_key IS NULL OR master_object_key LIKE product_id::text || '/%'`** (per-product prefix as renditions; Hassan L3) |
| `master_sha256` | `bytea` | yes | CHECK `octet_length = 32`; same nullability as the key |
| `media_type` | `text` | yes | Found by inspection: CHECK `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif` |
| `pixel_width`, `pixel_height` | `integer` | yes | CHECK `BETWEEN 1 AND 12000` (Hassan, D 8.4) |
| `byte_size` | `bigint` | no | CHECK `> 0` |
| `taken_down_at`, `taken_down_by_account_id`, `takedown_reason_code` | | yes | All three iff `state = 'taken-down'` |
| `version`, `created_at` | | no | CA1 |

The client's file name is never stored (D 6.2). Index `(market_id, product_id, created_at)` (the
product's photos; the master retention job, 10.2); partial `product_images_market_id_created_at_raw_idx`
`(market_id, created_at) WHERE raw_object_key IS NOT NULL` (the sweep of 10.2: stuck intake **and**
unconfirmed raw deletes; it replaces the earlier intake-only partial index).

Hassan L3: column-level grant `UPDATE (state, refusal_code, raw_object_key, master_object_key,
master_sha256, media_type, pixel_width, pixel_height, taken_down_at, taken_down_by_account_id,
takedown_reason_code, version)` (`product_id`, uploader, `byte_size`, `created_at` never change); and
trigger `product_images_delete_guard` (`BEFORE DELETE`, SQL in 5.1) refuses a `DELETE` unless the row
is `received`, `scanning`, `clean` or `refused` (`23001`): a `public` or `taken-down` image is never
deleted (measured).

`product_image_renditions` (insert-only): PK `(market_id, image_id, size_code, format_code)`; `format_code` (migration `20261111030000_catalog_image_formats`, SEO 6B-2) is `jpeg` (default, every older row), `webp` or `avif` by CHECK, and an object key has no dot, so the WebP of `large` is `<product>/<image>/large-webp`; `size_code` CHECK
closed list (`thumb`, `medium`, `large`; final with ADR-0029); `object_key text NOT NULL` with
**CHECK `object_key LIKE product_id::text || '/%'`** where `product_id` is copied and bound by FK
`(market_id, image_id, product_id)` → `product_images` (per-product key prefix, Hassan L2); `sha256
bytea` (32); `byte_size`, `width`, `height`; `created_at`. Whether a rendition is in the public bucket
follows the image `state` (`public`), not a column here, so the row stays insert-only.

### 3.19a `product_image_masters`, `photo_studio_settings`, `photo_studio_jobs` (photo studio phase 1a)

Design: `design/catalog/product-images/product-image-studio-design-fa.html` (project files), sections 7 and 9.

- `product_image_masters` (PK market, image): the server's own re-encoded copy of the upload (metadata-free JPEG, at most 4096 px, quality 92), the only input of every studio step. Key `<product id>/<image id>/master` (CHECK). Not a rendition: it shares the key space of the photo files but is never served: the read routes accept only `thumb | medium | large` (with `.webp` / `.avif`), so `master` answers not-found (tested). Deployment must not expose the object store or its CDN by key prefix (DevOps note for 1b). A master is deleted with its photo; deletion with the account follows the product's own removal. Insert-only (a trigger refuses UPDATE); goes with the photo row by the cascade, and the use cases delete its file with the renditions. A taken-down photo keeps its master row and file for the dispute; the studio no longer processes it. Written only while the Market's studio is on.
- `photo_studio_settings` (PK market, version): versioned, insert-only (triggers). The current version is the highest; a Market with no row has the studio off. Background `#RRGGBB`, fill 50 to 100 %, shadow and retouch strength 0 to 100. The admin page that writes it is phase 3.
- `photo_studio_jobs` (PK market, id): the queue of the `photo-worker` (phase 1b). Status `queued | running | done | failed`; priority 0 (a seller's photo) or 1 (import); lease (`locked_by`, `lease_expires_at`, `heartbeat_at`); `steps` is a JSON array log. Unique (image, settings version, engine version) makes a second enqueue of the same work a no-op. A running job holds a lease, a finished one has `finished_at`, a failed one has `failure_code` (CHECKs). Partial indexes: queued by (priority, age), running by lease end. The application role may update only the columns that move. Goes with the photo (cascade). The worker (1b) must clear `locked_by` and `lease_expires_at` in the same UPDATE that sets `done` or `failed`, and a failed job is retried in the same row (back to `queued`, `attempts` + 1, `failure_code` cleared) so the unique key holds; `steps` holds at most 64 entries (CHECK). Finished rows are kept for now (retention: future-enhancements register).

### 3.19b `product_image_studio_renditions` and the photo worker (photo studio phase 1b)

- `product_image_studio_renditions` (PK market, job, size, format): the files of one finished studio job: size `thumb | card | medium | large` (`card` 480 px is new), format `jpeg | webp | avif`, always square. Key `<product id>/<image id>/studio-<job id>/<size>[-webp|-avif]` (CHECK ties it to the job's photo and job id). Insert and delete only (a trigger refuses UPDATE). Cascades from the photo and the job. A job's set replaces the older set of the same photo in the unit that marks the job done; the replaced files are deleted after the commit (the orphan sweep removes what a crash leaves). Not served by any route until phase 1d: a studio file is no rendition, so the public read routes and the three public sizes are unchanged.
- The worker (`APP_ROLE=photo-worker`, no HTTP, no relay, no scheduler; the third role of the worker deployment decision) runs `catalog.run-photo-studio-job` over and over. The claim is a Prisma compare-and-set (read the next candidates by priority and age, take one with an update that names the status and attempts it saw), not `FOR UPDATE SKIP LOCKED`, because platform raw SQL is a closed list of named statements; two workers after one job cannot both win. A job is held by a 2-minute lease renewed every 30 seconds; a job whose lease ended is taken again; after 3 claims it is failed with `attempts-exceeded`. A fault in storage or a timeout puts the job back in the queue in the same row (`attempts` stays, `failure_code` and `finished_at` cleared, lease cleared); a master that is missing or is no picture fails at once (`master-missing`, `unreadable`); a photo taken down meanwhile fails with `taken-down` and gets no files.
- Processing runs inside the worker process (sharp), not in a child process: with the cutout engine out of this phase there is no model to isolate; the job timeout (`PHOTO_WORKER_JOB_TIMEOUT_MS`, default 60 s) drops a late result, and the process count and `PHOTO_WORKER_CONCURRENCY` (1 to 2) bound the load. The cutout engine (phase 2) will run in its own isolated service, never in this process.
- Retouch is correction only (white balance from the neutral border, a capped exposure and contrast curve applied to brightness only): saturation is never raised (a test checks it). Cutout and shadow are recorded as `skipped` in `steps`.
- Rows of `done` jobs must not be purged while their studio files are in use: the studio rendition FK to the job cascades (the rows would go, the files stay for the sweep). A job only replaces the set of an OLDER job of the photo; a late older job records nothing and removes its own files (tested). Sharp refuses a master over 17 MP (`limitInputPixels`); a late result after a timeout is dropped, and attempts are capped at 3.
- Deployment (Kazem): the role has no HTTP, so liveness is the `photo-worker.heartbeat` log line (every 60 s); the stop grace must be at least 30 s; size the unit's memory for `PHOTO_WORKER_CONCURRENCY` images of 1600 px being encoded to 12 files each (start with 1).
- DevOps note (Kazem): the master and the studio files share the object store with the public renditions; the store and any CDN must not be exposed by key prefix. Only the routes that parse `thumb | medium | large` may read it.

### 3.19c `product_image_quality` (photo studio phase 1c)

- One row per photo (PK market, image), written once with the studio job's result in the unit that marks the job done (a trigger refuses UPDATE; the photo's row goes with it by the cascade). `flags` is a subset of `small | blurry | dark | bright | cut-off | duplicate` (CHECK); `metrics` holds the numbers behind them (longest side, Laplacian variance, mean brightness, how the frame check went); `dhash` is the 64-bit difference hash (8 bytes). `duplicate_of_image_id` is set exactly when `duplicate` is a flag; it is a hint, not a foreign key (the earlier photo may be deleted).
- Rules (`platform/images/quality-checks.ts`, from the private master, no AI, no mask): `small` under 1000 px on the longest side (Q4); blur = variance of the Laplacian of a 512 px grey copy under 20; `dark` = mean brightness under 55 or over 60 % of pixels under 40; `bright` = burnt out (mean over 235, over 70 % of pixels at 250 or more and almost nothing darker, so a normal white background is not flagged); `cut-off` = the product touches the frame, judged only on a plain background (the four corners agree and most of the border is that colour), otherwise the step records `skipped:busy-background` (the mask of phase 2 will judge it); `duplicate` = the hash is within 4 bits of another already-checked clean photo of the same product (same seller): whichever finishes second is flagged, so two photos handled at once cannot both miss it. `duplicate_of_image_id` is for the seller only, never shown to buyers.
- Refusal (Q4): while the Market's studio is on, an upload under 500 px on its longest side (read from the decoded renditions, not from the master) is refused with `file.too-small` before anything is stored; with the studio off the old 200 px minimum stays.
- Quality control never fails a job: an unreadable master records the step as skipped. Nothing shows the flags until phase 1d (`ProductImage.qualityFlags` is read for it). Thresholds are first values; tune them on real photos before 1d shows chips.

### 3.19d `product_image_studio_choices` and what the panels and the shop show (photo studio phase 1d)

- `product_image_studio_choices` (PK market, image): which version of a photo the shop shows, `studio` or `original` (CHECK). A photo with no row is `studio`. One row per photo, inserted at the first choice and then updated (the application role may update `choice`, `chosen_at`, `chosen_by_account_id` only); goes with the photo by the cascade. A choice changes only which of two files made from the same reviewed upload is served: nothing is re-reviewed. An admin's choice on a PLATFORM product is audited (`catalog.product.image-studio-choice-changed`); a seller's is not (like their other photo edits).
- Panel state of a photo (`studio.state`): `none` (the studio never queued a job: off, or an older photo; nothing shown), `processing` (newest job queued or running and no finished set yet), `studio`, `original-used` (a finished set exists; by the choice), `unavailable` (the newest job failed and no set exists). A newer job running over a finished set keeps the finished set shown. `studio.flags` are the 1c quality warnings. The seller and admin photo lists carry it, and so does an upload's answer (`processing` when the Market's studio is on).
- Reads: the seller and admin rendition routes take `?version=studio` (sizes `thumb | card | medium | large`; default the Original, sizes `thumb | medium | large`), so a panel can show before and after whatever the choice. The public route is unchanged in shape: for a photo of a published revision it serves the studio file of the same size and format (the newest finished set) unless the Original was chosen, or the set has no file of that size and format (then the Original's file answers). `imagesOf` reports the studio `large` size (square) for such a photo, so the shop's width and height follow the picture it serves. `card` is not on the public route yet (register: `photo-card-size-in-shop`).
- Panels (relay allowlists extended: `PUT .../images/:id/studio-choice`, the `version` query on the photo reads, and the `card` size for the seller): `PhotoStudioControl` in `packages/ui` shows the status label, the before and after pictures as a radio choice, and the quality warnings; the lists ask again every 5 seconds (up to 5 minutes) while a version is being made. Shop tile CSS is unchanged (`cover`; contain for the Original waits for switch-on, register `photo-tile-original-contain`). Not built (register): the blurred placeholder, the tile background from the Market setting, the `card` size in the shop.

### 3.19e The cutout engine port (photo studio phase 2a)

- No new table. `platform/images/cutout-engine.ts` is the port (`CutoutEngine`: name, version, `cutout(rgb, w, h)` answers a one-byte-per-pixel mask). The studio pipeline takes the engine as an optional argument; with none, the `cutout` step is recorded `skipped:engine-off` and the photo keeps its background. With one, the mask is believed only when it has the working size and covers 3 % to 95 % of the picture; otherwise the step is `skipped:mask-*` (or the failure code) and the photo is kept as it is (white frame still applies). A good mask cuts the product (edge softened one pixel), draws a soft contact shadow from the same mask and puts both on the Market's background colour. The engine gets an `AbortSignal` that fires when the job's time is up (it must stop and free its memory before the next job starts). After the cut the picture is cropped to the product's box (padded for the shadow), so the layout centres and sizes the product itself. Any throw or wrong-shaped answer only skips the step. Open for 2b: the job's idempotency engine version must include the engine name and version once an engine is on. The `CUTOUT_ENGINE` token is bound to `null` until phase 2b adds the `local-cpu` adapter. The GPU adapter is deferred (FE photo-cutout-gpu-service: no AWS account).

### 3.19f The `local-cpu` cutout adapter (photo studio phase 2b)

- No new table. `platform/images/local-cpu-cutout.ts` runs `cutout-child.js` (BiRefNet ONNX on the CPU, optional `onnxruntime-node`) as a child process of the photo worker, one photo at a time: bare environment (no secrets), weights checked against `PHOTO_CUTOUT_MODEL_SHA256` before the first run, a run starts only when the container (cgroup) has `PHOTO_CUTOUT_MODEL_MEMORY_MB` free, the child is killed on the time limit or an abort and the engine answers only after it has ended, a killed child is `cutout.out-of-memory`, and only known child codes reach the log. Config `PHOTO_CUTOUT_*` (app-config `photoCutout`); in production it is refused unless `PHOTO_CUTOUT_ALLOW_IN_PRODUCTION=true` (john 10 Dec: staging only for now). Deployment (Kazem): a unit of its own with a hard memory limit 16 to 18 GB, concurrency 1, no network, away from the API; a fixed monthly cost to tell john before production.
- The job idempotency version `STUDIO_ENGINE_VERSION` stays `studio-1`: switching the engine on for a Market bumps it (and the Re-process all of phase 3) in the switch-on change. The model contract (1024 px input, ImageNet normalisation, sigmoid logit out) is verified by the recorded eval of 2e.

### 3.19f-1 The cutout measurement tool and the first numbers (photo studio phase 2e)

- `apps/api/scripts/photo-cutout-eval.mjs` runs the real studio pipeline with the real `local-cpu` engine over a folder of photos (needs `pnpm build` and `onnxruntime-node` resolvable from `apps/api`) and records time, peak child memory, mask coverage and the step log per photo, plus a before/after card for the human check. It is a staging tool, never run in CI.
- Weights: `onnx-community/BiRefNet-ONNX` (MIT), `onnx/model.onnx` SHA-256 `58f621f00f5d756097615970a88a791584600dcf7c45b18a0a6267535a1ebd3c` and `onnx/model_fp16.onnx` SHA-256 `3654c741eb80bd926ada8fed1713b506ccf8d30eb1f6487e87eb9f234f33df09`. The input and output are float32 `[1,3,1024,1024]` and `[1,1,1024,1024]` in both files; the child's ImageNet normalisation matches `preprocessor_config.json`.
- Found by the first run: the child answered three equal channels instead of one (sharp keeps three channels for a one-channel raw input), so the engine rejected every answer as the wrong size; the child now picks one channel.
- First numbers (4 CPU, 16 GB host, one photo per child, 6 test photos): about 25 s a photo including the model load, peak child memory about 9.2 to 9.3 GB, the same for the full and the fp16 file (fp16 gives no gain on CPU). Quality on real seller photos is measured separately. The tool takes `--sha256` and refuses weights with another hash (compare with the two values above); the mask coverage in its table is the pipeline's own step-log value. The measured peak (about 9.3 GB) is below the default `PHOTO_CUTOUT_MODEL_MEMORY_MB` of 14336 (the eval script's own default is 6 GB: pass `--memory-need` to match the setting under test); the container limit still needs a margin above the peak.

### 3.19g The Market cutout switch and `photo_studio_cutout_runs` (photo studio phase 2c-1)

- `photo_studio_settings` gains `cutout_mode` (CHECK `off`, `local-cpu`; default `off`) and `cutout_daily_cap` (CHECK 1 to 5000; default 100). A change is the next settings version (insert-only, the other settings copied; the first version starts from the defaults, studio off). Admin route `GET|PUT catalog/admin/photo-studio/cutout`: the read is any admin's (the red banner on every admin page); the change needs the protected `catalog.photo-cutout.manage`, never in an acting-as session, and spends a fresh two-step code (`catalog.photo-cutout.change`) for every change but switching off alone (so it can be stopped at once). Audit `catalog.photo-studio.cutout-changed` (version, mode, cap, when the code was verified).
- `photo_studio_cutout_runs` (PK market, job, attempt; index market, started_at; insert-only: `SELECT, INSERT` only, no-update and no-truncate triggers): one row per cutout the photo worker starts, written in a short unit before the engine runs, so the daily cap counts runs that time out or fail too. **No foreign key to the job** (Hassan, Mojtaba): jobs go with their photo, and a seller may delete a photo, so a cascade would let upload, cutout, delete empty the cap. Growth: at most the cap per Market per day (5000 a day is about 1.8 M rows a year); rows older than 30 days are removed by a retention sweep to be built before production switch-on (FE photo-cutout-runs-retention), partitioning by month if a Market's volume ever needs it. Engine text `<name>-<version>`.
- The worker decides per photo, just before processing, whatever settings the job was queued with: the engine runs only when this worker has one, the Market's current mode names it, fewer than the cap started in the last 24 hours (UTC instants, no zone), the Market's queue holds at most `PHOTO_CUTOUT_MAX_QUEUE` jobs (default 50) and the 1-minute load per CPU is at most `PHOTO_CUTOUT_MAX_LOAD_PER_CPU` (default 0.85). Otherwise the photo is processed without the cutout (white frame, own background) and the step log says `skipped:switch-off|daily-cap|queue-long|load-high|gate-unavailable` (any read failure is no cutout). Several workers at once may pass the cap by the few runs they start together; the plan runs one. Pausing on the API's own latency needs a metric the worker cannot read today (FE photo-cutout-api-latency-pause); the separate deployment unit keeps the cutout off the API's machine.
- `STUDIO_ENGINE_VERSION` stays `studio-1`: the switch is part of the settings version (a switch makes later uploads new work), and the step log and the run row name the engine and its weights. Re-process all (phase 3) is how older photos get the cutout.

### 3.19g-1 The studio settings page (photo studio phase 3a)

- Admin route `GET|PUT catalog/admin/photo-studio/settings` (use cases `catalog.view-photo-studio-settings` and `catalog.set-photo-studio-settings`): the studio on or off, `background_hex` (`#RRGGBB`, stored upper case), `fill_percent` (50 to 100), `shadow_strength` and `retouch_strength` (0 to 100), with `cutoutMode` read only (3.19g changes it). Both need the protected `catalog.photo-cutout.manage`, the key of the Settings › Photo studio page (no new permission: the page already asks it, and a product viewer must not gain the Settings menu); admin population only, never in an acting-as session. Closed JSON body with `expectedVersion` (`conflict.stale` otherwise); the same values change nothing.
- Every change but switching the studio off alone spends a fresh two-step code (`catalog.photo-studio.change`, admin, locked), so the studio can be stopped at once. A change is the next settings version (insert-only; the cutout switch copied) and one audit row `catalog.photo-studio.settings-changed` (version, enabled, the colour as the integer `backgroundRgb` because audit fields hold no free text, fill, shadow, retouch, when the code was verified). No schema change.
- It applies to photos uploaded from then on: a job names its settings version. Photos already processed keep their look until Re-process all (phase 3b). The admin page shows a live preview on three drawn samples (background, fill and shadow; retouch works on real photos only). The quality thresholds stay code constants for now (FE photo-quality-thresholds-tuning).

### 3.19h The seller's background removal quota and `photo_studio_seller_cutouts` (photo studio phase 2d)

- The membership entitlement `catalog.photo-studio` (memberships notes) decides a seller product's background removal, after the Market's switch (3.19g): the order of design section 15 is Market switch, then the seller's override, then its plan (the facade orders the last two). Platform products have no quota: the Market's daily cap only. The claimed job carries the owning seller (`products.owner_seller_id` of a `SELLER` product; null for `PLATFORM`).
- The worker asks memberships (`sellerEntitlements`, system actor) before the gate's unit, then, in the unit, after the Market's checks: `off` is `skipped:plan-off`; `manual` is `skipped:plan-manual` unless the job is the seller's request for that photo (3.19i); `automatic` cuts out while the seller's photos counted this Market calendar month (ADR-0005: the Market's zone, the same month as the assistant's quota) are fewer than `cutoutsPerMonth`, else `skipped:monthly-limit`; an answer that cannot be read is `skipped:plan-unavailable` (fail closed).
- `photo_studio_seller_cutouts` (PK market, image; index market, seller, month; insert-only: `SELECT, INSERT` only, no-update and no-truncate triggers; CHECK month is a first day): one row per seller photo, written in the gate's unit when its first cutout starts. **A photo counts once**, whatever later runs it (a retry, a timeout, a new settings version, Re-process all); a photo counted before runs again even at the limit. **No foreign key to the photo** (as 3.19g): deleting a photo gives nothing back. Growth: at most the photos sellers upload under their quotas. Rows are kept while the photo exists (the PK is the "counts once" guard: sweeping a row would make Re-process all count the photo again); a later sweep may remove only rows of photos that no longer exist from months before the current one. **Accepted overshoot** (Mohammad, Mojtaba): the count and the insert run at READ COMMITTED without a per-seller lock, so several workers at once may pass a seller's limit by the photos they start together (at most the number of workers; the plan runs one). A per-seller transaction advisory lock is the fix if more workers ever run. The membership is read for each photo before the gate (one small read in its own unit, also while the Market switch is off).

### 3.19i Remove background requests and the seller's quota read (photo studio phase 2d, PR 3)

- `photo_studio_jobs.cutout_requested_by uuid NULL` (identity's account id, no foreign key; written by the insert only, no UPDATE grant): a job the seller queued with **Remove background** (`POST catalog/seller/products/:productId/images/:imageId/remove-background`, use case `catalog.own-product-image-remove-background`, key `catalog.own-product.edit`, approved sellers). Null for the jobs the upload queues.
- The unique key of 3.19a/1b becomes two **partial** unique indexes (Prisma does not model them; listed in `outbox-catalog.db-spec.ts`): `photo_studio_jobs_work_key` (market, image, settings version, engine version) `WHERE cutout_requested_by IS NULL` keeps the upload's jobs idempotent; `photo_studio_jobs_open_request_key` (market, image) `WHERE cutout_requested_by IS NOT NULL AND status IN ('queued','running')` allows one open request per photo (a second answers `cutout.in-progress`). A request is a new job of the current settings version; it runs at priority 0, and its set replaces the older one as any newer job does (3.19b). Down: the requested jobs are deleted first (their rows may repeat the upload's key); their studio sets go with them by the cascade, so those photos show the Original until processed again.
- The worker: a requested job lets a `manual` plan cut the photo out; the Market switch, the daily cap, the queue and load checks and the monthly quota apply as for `automatic` (3.19g, 3.19h). A photo counted before runs again without counting.
- The use case checks first, so the seller gets a plain answer (the worker checks again): the seller's own live product and a clean photo with a master (else `image.not-found`); the membership (`ownEntitlements`; unreadable `cutout.unavailable`, `off` `cutout.plan-off`); the Market's studio on and cutout mode not `off` (`cutout.unavailable`); no job of the photo queued or running (`cutout.in-progress`); the ready set not already without background (`cutout.already-removed`); a photo not counted yet only while this month's count is under `cutoutsPerMonth` (`cutout.monthly-limit`); the Market's daily cap not reached (`cutout.daily-cap`, 429); fewer requests of the seller in the last 24 hours than half the Market's daily cap (at most 100), and for a photo counted before (it runs again without counting) no other request of it in the last 24 hours (`cutout.retry-later`, 429; Hassan: otherwise one seller could spend the Market's daily cap on a photo whose cutout keeps failing). The partial index `photo_studio_jobs_requests_idx` (market, created_at) `WHERE cutout_requested_by IS NOT NULL` serves both counts. Closed in phase 3b (3.19j): a photo counted before runs its cutout again under a `manual` plan too, so Re-process all, or any later upload-key job, keeps a background the seller had removed (it is counted, so it costs no quota). No audit row: the seller's own photo within its plan; the job row keeps who and when.
- The photo views (seller and admin lists) carry `studio.background`: `removed` when the newest ready set's job logged a cutout `ok:`, `requested` while the newest job is a request that waits or runs, else `kept`.
- `GET catalog/seller/photo-studio/quota` (`catalog.own-photo-studio-quota`, key `catalog.own-product.view`, also while not approved): `available` (studio and cutout engine on in the Market), `cutoutMode`, `cutoutsPerMonth`, `used` (photos counted this Market calendar month) and `resetsOn` (the first day of the next one). Read only; the seller is always the caller's own.

### 3.19j Re-process all: the operator command (photo studio phase 3b)

- `photo_studio_jobs.priority` CHECK becomes `0, 1, 2` (migration `20261210220000`): 2 is Re-process all, below a seller's own photo (0) and an import (1), so a long re-run never holds back new uploads. Down: its queued or running jobs are deleted (a new run queues them again) and the finished ones move to 1.
- Use case `catalog.reprocess-photo-studio` (rule `system`), run by the operator command `reprocess-photo-studio --market <id> --batch <n>` (1 to 50000 photos a run). While the Market's studio is on (else `studio.off`), it queues one job at the current settings version and `STUDIO_ENGINE_VERSION` for every clean photo that has no upload-key job at that version, in pages of 200 (one unit and one `INSERT ... ON CONFLICT DO NOTHING` each), at most `--batch`. **Resume**: a queued photo is off the list (the anti-join on the `photo_studio_jobs_work_key` partial index), so a run that stops (crash, batch cap) is resumed by running it again; no cursor is kept. The answer (counts only): `settingsVersion`, `queued`, `legacy`, `remaining`; exit done when `remaining` is 0. The command reads no file: the work is the photo worker's.
- **Legacy photos** (no master: uploaded before the studio) are queued too. The worker's claim takes the photo's stored `large` JPEG in place of the master (the biggest picture kept; the raw upload never was), logs the step `source` `legacy-large` first, and never writes a master for it. A legacy photo whose `large` file is gone fails `master-missing` at once, like a missing master. The Q4 refusal under 500 px is not applied again (the photo was accepted before); the 1c quality check runs on the `large` picture.
- A photo counted against the seller's quota (3.19h) runs its cutout again under a `manual` plan as well (the 3.19i gap), and counts nothing.
- **Re-process all never spends a seller's quota**: a re-process job (priority 2) of a seller's photo not counted before gets no cutout (`skipped:reprocess-uncounted`), whatever the plan; the seller can still ask with Remove background. Platform products follow the Market's switch and daily cap as before. (Mohammad; owner decision 11 Dec 2026: Re-process all does not spend the seller's quota.)
- **A removed background is never brought back by a transient refusal**: when a re-process job's cutout is refused for a reason that passes (`daily-cap`, `queue-long`, `load-high`, `gate-unavailable`), because the membership answer could not be read (`plan-unavailable`, for example during a memberships outage), or by the no-quota rule (`reprocess-uncounted`: a photo whose background was removed before quotas existed, phase 2c-1, is not counted) and the photo's ready set had its background removed (its job logged a cutout `ok:`), the job fails at once with `cutout-deferred` (no retry) and the ready set stays. That photo is not queued again at the same settings version (the upload key holds); the next settings version re-runs it (register: `photo-studio-retry-deferred-cutouts`). `switch-off` and `engine-off` are the operator's choice, and `plan-off` the seller's plan; they are not deferred. A `reprocess-uncounted` photo is deferred at every settings version (the next one defers it again), so it keeps its old set until the seller uses Remove background. The no-quota rule is checked before the manual plan's rule, so a manual plan cannot bring back a background removed before quotas.
- The cutout gate's queue length (`PHOTO_CUTOUT_MAX_QUEUE`) counts priorities 0 and 1 only, so Re-process all's own backlog never stops the cutout of new uploads.
- The candidate page walks `product_images` by primary key with a keyset cursor kept within one run (a new run starts from the bottom); the relation filter is Prisma's `NOT IN` subquery over the jobs of that version (a hashed subplan, rebuilt on each page: its cost grows with the jobs of that version, so a run is roughly pages × jobs on that side; acceptable at pages of 200, Mojtaba). The legacy count is a second count, asked only by the admin's confirm dialog.
- The admin button (3b, second PR): `GET|POST catalog/admin/photo-studio/reprocess` (use cases `catalog.view-photo-studio-reprocess` and `catalog.start-photo-studio-reprocess`, key `catalog.photo-cutout.manage`, admin population only, never in an acting-as session). The read answers the studio on or off, the settings version, the photos waiting (and how many are legacy), the cutout mode, the press cap (5000) and a rough worker time (3 s a photo, 25 s with the CPU cutout; phase 2e). The start takes a closed body `{ expectedVersion }` (another version is `conflict.stale`; studio off is `studio.off`, 409). When no photo waits it answers at once with nothing queued, no code and no audit. Otherwise, in one unit, it spends a fresh two-step code (`catalog.photo-studio.reprocess`, admin, locked) and writes one audit row `catalog.photo-studio.reprocess-started` (version, waiting, requested, when the code was verified); then it queues up to 5000 photos through the routine of the command (`application/photo-cutout/studio-reprocess.ts`). The admin presses again (or runs the command) for the rest. Settings › Photo studio shows it as its own section under Studio, apart from Save: the button reads the numbers afresh, then a confirm dialog shows the count, the legacy photos, the rough time, what is left for another press and a cutout note. The time is an upper bound (it charges the cutout to every photo, though the daily cap stops most; rounded to 5 minutes, or to whole hours above two hours). A press refused for the studio off or a stale version, or one with nothing waiting, is answered from a read-only unit first (a missing or spent code is refused inside the read-write unit); neither unit counts legacy photos. If queuing fails after the code and the audit row (503, logged with the correlation id), the audit's `requested` overstates; pressing again with a new code resumes, as nothing is queued twice. A settings save between the audit and the queuing leaves those jobs at the older version; the next press queues the photos again at the new one (Hassan, accepted). A failed read shows only in this section; the rest of the page still works. Tests over HTTP cover an acting-as session (refused at the actor guard today, and by the use case for SEL-08), a missing CSRF header, a spent code and the 5000 cap.
- Not built (register): Remove background for a legacy photo (FE `photo-studio-legacy-remove-background`; the seller's request still needs a master).


- Seller panel (PR 3b): the Photos section of the product form shows `N of M left this month` and when a photo counts; at 80% an attention banner; at the limit the banner says new photos stay on the white frame until `resetsOn`, with **Upgrade plan** to the storefront contact form, topic Selling (owner decision 10 Dec 2026; the panel's `PANEL_STOREFRONT_ORIGIN`, hidden when unset). Each ready photo with `background: kept` has **Remove background** while the month has photos left. Deferred: FE-20261210-seller-membership-plan-page, -photo-cutout-skip-reason-for-seller, -photo-cutout-retry-after-header, -photo-reprocess-keeps-removed-background.

### 3.19k The studio in the product version review (photo studio phase 3c, PR 1)

- `GET catalog/admin/products/:p/revisions/:r/images` (`catalog.product-revision-image-list`, `catalog.product.view`) now gives each photo a `studio` part, the same view the seller and the product form read (`studioViewOf`): `state` (none, processing, studio, original-used, unavailable), `choice` (what the shop shows), `flags` (the quality warnings of 3.19e) and `background` (removed, requested, kept). The list reads the same rows as `find` (newest finished studio set, newest job, choice, quality), in its one read-only unit; no new table or index, no migration.
- The admin review page shows, per photo, what the shop shows in words and the known warnings as short chips (unknown codes are dropped); **Compare** (only when both versions are ready) opens the Original and the studio version side by side through the existing admin read route (`large`, `?version=studio`), the shown one marked by a label and a thicker border, with the background state and each warning in full. A taken-down photo shows no studio part. Read only: the admin's Re-process and forced Use original are PR 2 (audited).

### 3.19l The admin's photo actions in the version review (photo studio phase 3c, PR 2)

Migration `20261211010000_catalog_photo_studio_admin_actions`. Both actions need `catalog.product.approve` (a reviewer who decides versions), the admin population and no acting-as session; both are audited with ids, version and booleans only.

- **Re-process one photo**: `POST catalog/admin/products/:p/images/:i/studio-reprocess` (`catalog.product-image-studio-reprocess`, audit `catalog.product.image-studio-reprocess-requested`). In one unit it queues a job at the Market's current settings version, priority 0, naming the admin in the new `photo_studio_jobs.reprocess_requested_by` (UUID, identity's id, no foreign key, insert-only). Like a Remove background request it is extra work for the upload's key: `photo_studio_jobs_work_key` now holds only where both request columns are null; `photo_studio_jobs_open_reprocess_key` (partial unique on market, image while queued or running) allows one open admin re-process per photo (`reprocess.pending`, 409); CHECK `photo_studio_jobs_one_request_kind_check` keeps a job from being both kinds. The worker treats it as Re-process all does (`reprocess`: never spends the seller's quota; a background removed before is kept when the cutout cannot run now). Re-process all still counts any job of a version, the admin's included, as that version's work. Studio off: `studio.off` (409). The shop keeps the ready set until the new one is done.
- **Force the Original**: `PUT catalog/admin/products/:p/images/:i/original-forced` `{forced}` (`catalog.product-image-force-original`, audit `catalog.product.image-original-forced-changed`, before and after: choice and lock; the same state again writes nothing). New column `product_image_studio_choices.original_forced` (boolean, default false; column UPDATE grant; CHECK `product_image_studio_choices_forced_check`: forced only with `choice = original`). Forcing writes or updates the photo's choice row to `original`, locked; lifting clears the lock and keeps the Original. While locked, `setStudioChoice` never chooses `studio` (its update names `original_forced = false`): the seller's choice and the platform product form answer `image.original-forced` (409). Views carry `originalForced: true` only when locked. The seller panel shows the choice read-only with a fixed line; the reason and a seller notice are a future enhancement (FE-20261211-photo-studio-forced-original-seller-notice).
- Admin panel: each studio tile has a **Photo studio** button (for a viewer only when both versions are ready); its dialog compares the versions when ready and, for a reviewer who decides, offers **Re-process** and **Use original** / **Allow studio**. A forced photo's tile says "Original set by Mondapac".

### 3.19m «Photo needs attention» in the Work queue (photo studio phase 3d)

No migration. A product needs attention when it is published and not paused and its published version holds a clean photo whose `product_image_quality.flags` is not empty (3.19e). One Prisma condition (`photo-attention.where.ts`) serves both readers, so the queue's number is the list's total.

- Work queue: admin queue `catalog.photos-need-attention`, level review (age limit 7 days), key `catalog.product.view` (`catalog.count-photos-need-attention`, one read-only unit, platform admins only). Count: the products; overdue: a warned photo checked before the age limit; oldest: the earliest `checked_at` of a warned photo of a shown version. The row links to the Products list with the filter.
- Products list: `photo=needs-attention` on `GET catalog/admin/products`, the export and the bulk selector, kept in saved filters; in the filter panel as **Photo status is Needs attention** (a chip). On the Inactive tab it matches none. The page reads `status`, `scope`, `categoryId` and `photo` from its link (unknown values are dropped), so a deep link opens filtered.
- A product leaves the queue when the photo is replaced, taken down, marked **Looks fine** by an admin (3.19m-2), or the product is paused or unpublished. Deferred: FE-20261211-photo-attention-which-photo (the warnings in the list).

### 3.19m-2 «Looks fine» (photo studio phase 3d-2)

An admin who has seen a photo's quality warnings and accepts it marks it **Looks fine**; the photo then leaves «Photo needs attention» (the Work queue count, overdue and oldest, and the Products filter `photo=needs-attention`: both read `photo-attention.where.ts`, which now asks for no mark). The warnings stay, and the seller still sees them.

- Table `catalog.product_image_looks_fine` (migration 20261211070000): one row per marked photo (`market_id`, `tenant_id`, `image_id`, `product_id`, `marked_at`, `marked_by_account_id`; PK (market, image); foreign key to the photo with ON DELETE CASCADE; market and tenant CHECKs). Inserted to mark, deleted to undo (grants SELECT, INSERT, DELETE; no UPDATE). A separate table because the quality row is written once (its trigger refuses UPDATE). A photo's bytes never change (a new picture is a new photo, checked again), so the mark lasts until the photo is replaced. The account is identity's id, no foreign key.
- `PUT catalog/admin/products/:p/images/:i/looks-fine` `{looksFine}` (`catalog.product-image-looks-fine`, key `catalog.product.approve`, admin population, never acting-as; CSRF). Answers `{looksFine}`. `image.not-found` (404) for a taken-down, unknown or other product's photo; `image.no-warning` (409) when the photo has no warning to accept. Audit `catalog.product.image-looks-fine-changed` (before and after: `imageId`, `looksFine`); the same state again writes nothing (the insert skips a duplicate, so two admins at once write one row).
- `GET .../revisions/:r/images` answers `looksFine: true` for a marked clean photo (admin only). In the version review's Photo studio dialog, a photo with warnings gets **Looks fine** or **Undo Looks fine** next to Re-process and Use original, with a line that explains it; the tile shows **Marked Looks fine**. Closes FE-20261211-photo-attention-looks-fine.

### 3.19n Copied photos across sellers (photo studio phase 3e)

Migration `20261211030000`: `product_image_quality` gains `dhash_bands integer[]` (GIN index), `copied_from_image_id` and `copied_from_product_id` (uuid, both or neither, never the photo itself: CHECK). Hints, not foreign keys: the earlier photo or product may be deleted. The row stays insert-only; the migration fills the bands of older rows with the trigger paused for that one statement.

- **Bands** (`dhashBands` in `platform/images/quality-checks.ts`): the 64-bit fingerprint cut into 5 bands of 13, 13, 13, 13 and 12 bits, stored as `band * 8192 + bits`. Two fingerprints within 4 bits (the duplicate distance) differ in at most 4 bands, so they share one exactly. A band that is all clear or all set is not indexed (a plain area matches too many photos), and a plain fingerprint (fewer than 8 set or clear bits: a flat picture) gets no band and is never compared. The migration's SQL computes the same values (a unit test pins one fingerprint for both).
- **Search** (in the unit that writes the quality row, once per photo): for a seller's photo only, the clean photos of other sellers' products (`scope = SELLER`, another `owner_seller_id`, not discarded) whose bands overlap (`&&`, the GIN index), oldest checked first, at most 200 candidates, compared bit by bit; the first within 4 bits is kept on the new photo. The earlier photo gets nothing: the later upload is the one that may be a copy. The seller's own other products and platform products are left out. Two copies checked at the same moment by two workers may miss each other (the plan runs one worker).
- **Who sees it**: the admin only, in the product version review (`GET .../revisions/:r/images` answers `copiedFrom: {productId, imageId, productCode}`; `productCode` null once that product is gone; nothing for a taken-down photo). The tile shows the chip **Same photo used by another seller**, a link to that product and a note that the seller may have the right to use it (a maker's photo). It is not a quality flag: the seller's views, the Work queue and the Products filter of 3.19m do not see it, and no seller learns of another seller's product.
- Deferred (register): FE-20261211-photo-copied-filter (find copies in the Products list), FE-20261211-photo-copied-platform-products, FE-20261211-photo-copied-older-photos (photos checked before 3e), FE-20261211-photo-copied-plain-bands (misses through plain bands).

### 3.19o Zoom size and the enlarged view (photo studio phase 3f)

Migration `20261211040000`: the size check of `product_image_studio_renditions` gains `zoom` (added `NOT VALID`, then validated). No column changes.

- **Making it** (`runStudio`, `platform/images/studio-pipeline.ts`): the working size is now 2048 px (the master's size; the cutout model still reads 1024). A photo whose working image is longer than large's product box (1600 x fill) gets a `zoom` square in the three formats, as big as the photo needs at the settings' fill and at most 2048 (`ZOOM_SIDE`): never an enlargement. Other photos get no zoom file. Photos re-processed from `large` (legacy, 3b) are 1600 px, so their zoom is up to 1600 / fill. The orphan sweep knows the `zoom` key.
- **Serving it**: the public route takes `zoom`, `zoom.webp` and `zoom.avif` (`parsePublicPhotoName`). The reader answers the zoom file of the newest finished studio set when the shop shows the studio version; otherwise that set's `large` file, or the Original's `large` file (Original chosen or forced, studio not run). So a zoom URL always answers what the buyer can see largest; the reported photo size (`width`, `height`) stays that of `large`. Panels may read the studio `zoom` like any studio size.
- **Buyer site** (the lightbox, `apps/web/src/product/photo-zoom.tsx`; new layout 26 Dec 2026): `photoZooms` on the product detail (one per photo); the gallery shows a round **Enlarge photo** button (and a click or tap on the photo) that opens a modal dialog. From 900 px it is a panel over the dimmed page: the photo in a tinted frame, and beside it the name, the seller, the thumbnails, and the price with Add to cart (the same cart line as the buy box). Below 900 px it fills the screen, with the thumbnails and a one-line buy bar under the photo. A photo opens at once with the file the page already has; the zoom picture (AVIF, WebP, JPEG) covers it when it arrives, and a photo is dropped only when both files fail. The zoom goes in steps, 100%, 150%, 200% and the file's real size (at least 200%): with the Zoom in and Zoom out buttons, `+`, `-` and `0` on the photo, a click or a double tap (200% at that point), two fingers, or Ctrl and the wheel. The percentage shows between the buttons, and a mini map shows which part is in view. The zoomed photo moves with the mouse, a finger or the arrow keys; while fitted, the arrow keys and a sideways swipe change the photo and a pull down closes the view. On an upright phone the thumbnails and the buy bar fade out while the photo is zoomed. The geometry is in `photo-view.ts`, the gestures in `use-photo-view.ts`. "Pinch or double-tap to zoom" shows for four seconds, the first time in a visit on a touch screen; nothing is stored for it. Close, Escape, a press beside the panel and the browser's Back close it: it has its own history entry (`use-window-entry.ts`), which a link followed from inside replaces. The page then shows the photo the buyer was on, with the focus on Enlarge photo. Zoom files are asked for only while it is open. A food clash with the buyer's own preferences is shown above Add to cart, as in the buy box. In a low window the thumbnails give way first and then the facts scroll; Add to cart always shows.
- Not in this step: the faint logo on large and zoom (3g, waits for the seller-terms clause). Deferred (register): FE-20261211-photo-zoom-original (zoom of a photo shown as the Original); FE-20261226-page-link-back-stale-page (Back after a plain link to a part of the page).

**Part 2, Open Graph link preview.** Migration `20261211050000`: the size check gains `og`, and `product_image_studio_renditions_og_jpeg_check` holds an `og` row to a 1200 x 630 JPEG (both `NOT VALID`, then validated).

- **Making it**: every studio set gets one `og` file (`OPEN_GRAPH`, 1200 x 630, JPEG only): the retouched photo fitted at the settings' fill (of 1200 and of 630) in the middle of the background colour; never enlarged. No brand bar and no mark (design section 13 puts a small Mondapac bar on it; it waits for the seller-terms clause, like the visible watermark).
- **Serving it**: the public route takes `og` (JPEG only; `og.webp`, `og.avif` are 404). Same fallback as zoom: the newest finished set's `og`, else its `large`, else the Original's `large`. The orphan sweep knows the `og` key.
- **Buyer site**: the product page's `og:image` and `twitter:image` are the first photo's `og` URL (`previewImage` on the product detail); without photos nothing changes. JSON-LD and the image sitemap still list the `large` photos. No `og:image:width` / `height` is sent: while the studio is off the answer is the square large file.
- Deferred (register): FE-20261211-photo-og-brand-bar.

### 3.19p The invisible mark (photo studio phase 3g)

Migration `20261211100000`: `photo_studio_settings` gains `invisible_mark boolean NOT NULL DEFAULT true` (a constant default: no row rewritten, the existing versions read true), and the new table `product_image_marks` (`market_id`, `tenant_id`, `mark bigint` 0 to 4294967295 by CHECK, `image_id`, `product_id`, `created_at`; PK (market, mark), unique (market, image)). Insert-only (triggers refuse UPDATE and TRUNCATE; grants `SELECT, INSERT`), and no foreign key to the photo on purpose: the number still answers after the photo is deleted, so a copy found later is still traced.

- **The mark** (`platform/images/invisible-mark.ts`, design section 13, no AI): one level of the Haar wavelet transform of the brightness; its low band cut into 4 x 4 blocks (8 x 8 pixels); in each block the largest singular value is moved to the middle of a quantisation cell (step 36, dithered per block) that says 0 or 1. The DCT of the textbook DWT-DCT-SVD scheme is orthonormal and keeps the singular values, so the block is used directly: the same mark. The payload is 48 bits, the 32-bit mark number and its CRC-16, repeated over every block (a 240 px thumb has 900 blocks) and read back by a weighted vote; a reading whose CRC fails is no mark. The change is the same on the three channels (the colour is kept), at most about 4 levels, PSNR about 45 dB. Measured on sample photos: read back from every size in JPEG 82, WebP 80, AVIF 55 and a JPEG re-saved at 60; an unmarked picture never reads (vote agreement near 0). It does not survive a crop or a resize; those copies are found by the difference hash (3.19n). The mark is not a secret: it points to the platform's own record of the photo, which is the proof.
- **Where** (`runStudio`): while the job's settings version has the mark on, the background is drawn at most 253 a channel (a pure 255 cannot be lifted), and every studio size, zoom included, and the `og` link preview are marked once before their encodings. The step log gains `mark` (`ok:invisible;sizes=N`, or `skipped:off`). The private master and the Original renditions are never marked.
- **The number**: drawn at random by the photo worker inside the claim's unit the first time a job of the photo needs it (insert with ON CONFLICT DO NOTHING, then read back by the photo; a number another photo holds is drawn again), and kept for every later set of the photo. A job whose settings version has the mark off draws none.
- **Settings**: `invisibleMark` in the GET and PUT of `catalog/admin/photo-studio/settings` (closed body, required), shown on Settings › Photo studio as **Invisible mark** On / Off. A change of it alone is a new settings version, spends the fresh two-step code (`catalog.photo-studio.change`) and is in the `catalog.photo-studio.settings-changed` audit (`invisibleMark`, optional so older rows still read). It applies to the photos processed from then on; photos done before 3g, or under a version with the mark off, carry none until they are processed again (Re-process all after a new settings version).
- Not in this step: the faint visible logo on large and zoom (waits for the seller-terms clause). Deferred (register): FE-20261211-photo-visible-logo, FE-20261211-photo-mark-crop-resize.

**Part 2, Check a photo.** No migration. `POST catalog/admin/photo-studio/check-photo` (`catalog.check-photo-mark`; key `catalog.photo-cutout.manage`, the Photo studio page's; admin population, never acting-as): body `{ data }`, a picture as base64 of at most 4 MiB (the photo body parser under the admin cookie and CSRF pre-filter; the panel BFF's image cap). JPEG, PNG, WebP or AVIF by signature (AVIF too: the shop serves it first, so a saved copy is often one), at most 2048 x 2048 pixels (the largest studio file; a bigger one is `file.too-many-pixels`, and the cap also bounds the read on the API event loop, about 0.3 s at that size), decoded with the upload's bounds (damaged file fails, no animation), flattened on white, read at its own size (`checkPhotoMark`), never stored; one check at a time per API process (else 503 `access.unavailable`, `Retry-After: 2`). The answer is `found` (mark, and the owner from `product_image_marks`: image, product, product code and scope, the seller of a seller's product, the photo now `clean`, `taken-down` or `deleted`, when the number was drawn), `unknown` (a valid mark no photo of this Market holds) or `none` (no readable mark), each with `clarity` and the file's size. A read: no step-up and no audit, one log line. Admin: a **Check a photo** section at the end of Settings › Photo studio: the picture is sent as it is (never shrunk in the browser), links to the product and the seller; `none` says a resized or cropped copy loses the mark, not that the photo is not ours.

### 3.19q The seller page's Photo studio card (photo studio phase 3i)

No migration, no new key. `GET catalog/admin/sellers/:sellerId/photo-studio` (`catalog.admin-seller-photo-studio`; key `catalog.product.view`; admin population only, an id that is not an id is `validation.failed`; `Cache-Control: no-store`; one read-only unit): `studioEnabled` and `cutoutAvailable` (the Market's two switches, as the seller's own quota read shows them), `used` and `resetsOn` (the seller's cutouts counted this Market calendar month, `photo_studio_seller_cutouts`, and the first day of the next month), and `photos`: the clean photos of the seller's own products (`scope = SELLER`, `owner_seller_id`) counted once each in this order: `original` (a choice row `original`, with `originalForced` the part an admin forced), `studio` (a studio rendition exists), `processing` (a job queued or running), `failed` (a job failed and no set exists and none is open), `waiting` (the rest: the studio was off, or the photo is older than it). The rows add up to `photos`. Seven plain `count` queries through the `product_images` relation filters (port `SellerPhotoStudioReader`, `PrismaSellerPhotoStudioReader`); no row is read and no photo is listed. An unknown seller answers zeros (no existence probe).

The seller's own mode and monthly limit are **not** read here: they are memberships' single entitlement answer (plan or open override), which the seller page already loads for its Membership card; the catalog module does not call memberships for an admin (`sellerEntitlements` is a system-actor read). The admin panel joins the two: Plan tab, a **Photo studio** card under Membership (`apps/admin/src/sellers/photo-studio-card.tsx`), read only, shown with `catalog.product.view`; the seller rows (mode, limit, override badge, used of limit) only with `memberships.plan.view`. The override itself stays where it was built (phase 2d): the Membership card's Give or End photo studio override (step-up, audit, reason). The card says when the Market's switch makes the plan moot (order: Market switch, then seller override, then plan, owner decision Q10) and how many photos failed.

Deferred (register): FE-20261211-photo-seller-section-list (the photos themselves, with their state, one click from the card).

### 3.19r The shop tile background (photo studio phase 3j)

No migration, no new key, nothing stored. `GET catalog/photo-tile` (`catalog.public-photo-tile`; rule `anonymous`, no session read, the request's Market; `Cache-Control: no-store`; one read-only unit) answers `{ backgroundHex }`: the Market's current studio settings background as upper-case `#RRGGBB` while the studio is **on**, else `null` (never saved, studio off, or a stored value that is not a plain hex colour). Nothing else of the settings leaves the route; an unreadable store is 503 `photo-tile.unavailable`.

The buyer site reads it once per request in the root layout (`loadTileBackground`, shared per request like the footer read) and checks the value again (`tileBackgroundOf`: only a six-digit hex). When there is a colour, `<html>` carries `data-tile-bg` and `--sf-tile-bg`; a tile that holds a photo (`.tile:has(.photo)`) then takes that colour and shows the photo with no multiply, so a studio photo and its tile are one colour whatever the admin picks on Settings › Photo studio. A tile with no photo (category illustration) and the whole site while the studio is off keep their own colour and the old multiply, as before.

Deferred (register): FE-20261211-photo-tile-bg-dark-palette (a dark palette still shows the studio colour behind a photo, which is right for the photo but a bright block on a dark page). Closed: FE-20261209-photo-tile-background-market-setting.

### 3.19s Turn and trim a photo before it is sent (photo studio phase 4a)

No API, no migration, no new key: the browser does all of it. In the seller panel's Photos section, "Add photos" no longer sends at once. The photos picked (up to the room left under the 8-photo cap) open one at a time in the "Adjust photo n of N" dialog (`photo-edit-dialog.tsx`), which shows a preview, "Turn left" and "Turn right" (quarter turns), "Make square" (the largest centred square), four 0 to 90 % trim sliders (left, right, top, bottom; at least 10 % of each axis stays, and a turn starts the trim again), "Undo changes", the size after the changes, "Leave this photo out" and "Send as it is" or "Send photo". Escape or the backdrop stops the rest of the batch. The photos picked go to the API one after another, as before, so the draft's photo list stays in order.

`preparePhoto(file, edit)` applies the turns and the trim with one canvas transform, then shrinks to 2048 px and re-encodes as JPEG exactly as before; the edit maths is pure (`photo-edit.ts`, tested). A photo the browser cannot open, or over 25 MB, is named in the error list and skipped. Store logo and banner, the import photo step and the admin panel's images are unchanged.

Deferred (register): FE-20261211-photo-edit-drag-handles (crop by dragging on the picture, fixed shapes), FE-20261211-photo-edit-other-uploads (the same tool in the admin product images, category image, store pictures and import photo step).

### 3.19t Live hints before a photo is sent (photo studio phase 4b)

Browser only: no API, no migration, no new key. In the "Adjust photo" dialog (3.19s) the picture as it would be sent, turned and trimmed, is measured on a 512 px grey copy and judged with the same thresholds as the server's quality control (`quality-checks.ts`; `photo-hints.ts` keeps them in step): longest side under 500 px "Too small" (the server refuses it while the studio is on, Q4; the dialog only warns, because the browser does not know whether the studio is on), under 1000 px "Small", Laplacian variance under 20 "Looks blurry", mean brightness under 55 (or 60 % of pixels under 40) "Too dark", and "Too bright" only when the picture is light everywhere with no darker product (a white background is normal). Hints follow the edits (120 ms after the last change), are notes with advice and never disable Send. "Cut off at the edge" and "Same as another photo" stay server-side (they need the plain-background check and the product's other photos).

Deferred (register): FE-20261211-photo-hints-edge-and-duplicate (the other two flags live).

### 3.19u Take a photo with the phone camera (photo studio phase 4c)

Browser only: no API, no migration, no new key. Where the browser can open a camera (`navigator.mediaDevices.getUserMedia`, which needs a secure page), the seller's Photos section shows "Take a photo" beside "Add photos". It opens a dialog with the live picture from the back camera (the front one on a laptop), a dashed square guide frame at 85 % of the height (the shop shows photos square, design section 5), and two live warnings from a 48 px grey copy sampled four times a second (`photo-capture.ts`): "Not enough light" (mean brightness under 60) and "The camera is moving" (two of the last three frame comparisons over 12 grey levels). "Take photo" saves the frame at the camera's own size as a JPEG file and hands it to the adjust step (3.19s, with the hints of 3.19t); nothing is sent before the seller sends it. A blocked or missing camera shows what to do (allow it, or use Add photos). The stream is stopped when the dialog closes. "Add photos" is unchanged, so the phone's own camera app and gallery still work through the file picker.

Not tested on a real phone in CI (jsdom has no camera): the dialog is tested with a mocked camera, and the screenshots use Chromium's built-in test camera.

Deferred (register): FE-20261211-photo-capture-shake-sensor (use the motion sensor and tap-to-focus), FE-20261211-photo-capture-several-shots (stay open for several photos in a row).

### 3.19v HEIC and HEIF photos (photo studio phase 4d)

Browser only: no API, no migration, no new key, no new dependency. The server still refuses HEIC at intake (ADR-0029 decision 11; the prebuilt libvips cannot decode HEVC): the browser always sends a JPEG. A HEIC photo goes through the adjust step (3.19s) like any other when the browser can decode it (Safari does; others only with an OS codec). When it cannot, `loadPreview` and `preparePhoto` tell a HEIC (declared type, file ending, or the `ftyp` brand in the first bytes, since Windows declares no type; `photo-heic.ts`) from a damaged file, and the Photos section says how to get a JPEG: iPhone Settings › Camera › Formats › Most Compatible, or share as JPEG; on Windows or Android export as JPEG. The file picker's `accept` stays JPEG, PNG and WebP on purpose: with it, an iPhone converts a HEIC to JPEG itself when it is picked, and adding `image/heic` would hand Safari the raw HEIC instead.

Owner decision 11 Dec 2026: the browser's own decoder only. A WebAssembly HEIC decoder (libheif is LGPL-3.0, about 2 to 3 MB, and decoding HEVC carries a patent-licence question for ADR-0029's rule) is not built. Register: FE-20261211-photo-heic-wasm-decoder.

### 3.19w Light sizes for store pictures, slides and the popup (photo studio phase 5, reduced by the owner on 12 Dec 2026)

The owner replaced phase 5 (category image studio, light part for six upload kinds) with one speed PR: store logo and banner, homepage slides and the popup picture get the formats and sizes the product photos already have, with no studio processing (no cutout, retouch or mark). The API writes JPEG, WebP and AVIF through the shared pipeline's `alternateFormats` and the buyer site renders a `<picture>`; the data and routes are in `design/data/storefront.md` section 6 and `design/data/sellers.md` (store pictures). Deferred (register, area catalog or content): FE-20261212-photo-studio-category-images, FE-20261212-light-sizes-blog-images, FE-20261212-light-sizes-review-photos, FE-20261212-light-sizes-reprocess-existing, FE-20261212-slider-mobile-picture.

### 3.20 `claim_text_rescans` (slice 18; D 6.4)

`id` PK; `source_event_id uuid` unique per Market (`certification-type-revised.v1`); `type_code`;
`state` CHECK `running`, `done`, `failed`; `phase` CHECK `products`, `offers`, `seller-categories`,
`platform-categories`, `attribute-definitions`, `proposals`; `cursor_id uuid` (keyset per phase);
`counts jsonb`; `started_at`, `finished_at`, `failed_at`. Grants `SELECT, INSERT, UPDATE`. A failed run
keeps its cursor and retries; it never clears a flag (D 6.4).

### 3.21 `attribute_relaxation_requests` (slice 21; D 8.2, D 17.1 items 5, 9)

One row per two-admin request, with its lifecycle on the row (D 8.2: `open` → `confirmed` |
`cancelled` | `expired`). Not insert-only: `status` moves once, out of `open`, and nothing else
changes after the insert except the columns that record that move (guard trigger below). The
history is the row plus the audit rows (`catalog.attribute-relaxation.requested`, `.cancelled`,
`.expired`, `catalog.attribute-definition.revised` with both account ids, D 11.3).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK `(market_id, id)` as everywhere |
| `market_id`, `tenant_id` | as 2 | no | |
| `definition_id` | `uuid` | no | FK `(market_id, definition_id)` to `attribute_definitions`. Unique `(market_id, definition_id, id)`: target of the same-definition FKs of 3.5 (Hassan M2) |
| `definition_version` | `integer` | no | The root's version named by the request (D 8.2); the confirm unit refuses if it changed. CHECK `> 0` |
| `kind` | `text` | no | CHECK `clear-material`, `archive`, `remove-from-family` (D 8.2; `delete` merged into `archive`, Q-K6) |
| `family_id` | `uuid` | yes | FK `(market_id, family_id)` to `attribute_families`; CHECK `(kind = 'remove-from-family') = (family_id IS NOT NULL)`. Unique `(market_id, family_id, id)`: target of the same-family FK of 3.5 |
| `status` | `text` | no | CHECK `open`, `confirmed`, `cancelled`, `expired`. No default (C2; Ali B2): the application writes `open` |
| `requested_by_account_id` | `uuid` | no | C4 |
| `requested_at` | `timestamptz(6)` | no | |
| `expires_at` | `timestamptz(6)` | no | `requested_at + 72 h` (D 8.2 proposal) computed by the application from Market configuration. CHECK `expires_at > requested_at AND expires_at <= requested_at + interval '168 hours'` (a backstop against a misconfigured period, not the 72 h itself) |
| `confirmed_by_account_id` | `uuid` | yes | |
| `closed_at` | `timestamptz(6)` | yes | When `status` left `open` (confirm, cancel or the job) |
| `cancel_reason` | `text` | yes | CHECK `requester`, `definition-changed`; CHECK `(status = 'cancelled') = (cancel_reason IS NOT NULL)` (Q-K14) |
| `version` | `integer` | no | No default (C2; Ali B2): the insert writes 1. CHECK `>= 1` (CA1; D 17.1 item 12a). Confirm, cancel and the expiry job each run one conditional update `… SET status = $to, version = version + 1 WHERE market_id = $m AND id = $id AND status = 'open' AND version = $v` (Prisma `updateMany`, count checked): 0 rows means another of the three won, and the unit is refused or (job) skipped |

CHECKs (the database backstop for Hassan 2):
- `attribute_relaxation_requests_two_people_check`: `confirmed_by_account_id IS NULL OR
  confirmed_by_account_id <> requested_by_account_id`;
- `attribute_relaxation_requests_confirmed_check`: `(status = 'confirmed') = (confirmed_by_account_id
  IS NOT NULL)`;
- `attribute_relaxation_requests_closed_check`: `(status = 'open') = (closed_at IS NULL)`;
- `attribute_relaxation_requests_confirm_in_time_check`: `status <> 'confirmed' OR closed_at <=
  expires_at` (a late confirm cannot be stored even if the unit's `Clock` check were skipped; the
  unit's own refusal `relaxation.expired` stays the control).

Indexes:
- `attribute_relaxation_requests_market_id_status_expires_at_idx` `(market_id, status, expires_at,
  id)`: the expiry job (`status = 'open' AND expires_at < $now`, keyset by `(expires_at, id)`) and
  the PA7 list (`status = 'open' AND expires_at > $now ORDER BY expires_at, id`; with a fixed
  period, `expires_at` order is `requested_at` order, so "oldest first" needs no second index). A full
  index as D 17.1 item 9 names it, not a partial `WHERE status = 'open'`: the table is tiny (tens of
  rows a year), so the closed rows cost nothing and one index serves any future status filter.
- **Partial unique** `attribute_relaxation_requests_open_definition_key` `(market_id, definition_id)
  WHERE status = 'open'`: at most one open request per definition. A uniqueness constraint does not
  depend on the plan, so the 10.9 caveat does not apply. The request unit first closes a stale `open`
  row of the same definition past `expires_at` as `expired` (same audit and event as the job), so a
  new request never waits up to 15 minutes for the job. This replaces the earlier root pointer
  `attribute_definitions.pending_relaxation_request_id` (removed from 3.5).

Guard trigger `attribute_relaxation_requests_guard()` (`BEFORE UPDATE OR DELETE`, plus the
`TRUNCATE` trigger of 5.1; SQL in 5.1, measured):
- `DELETE` refused (`23001`);
- on `UPDATE`, `OLD.status` must be `open` (`23001` otherwise: a closed request never changes);
- every column except `status`, `confirmed_by_account_id`, `closed_at`, `cancel_reason` and
  `version` must be unchanged (`23001`; Ali B1, Hassan L1: `cancel_reason` is writable, so a cancel
  succeeds);
- `NEW.version = OLD.version + 1` (`23001`);
- when the row leaves `open`, `closed_at` must lie within ±5 minutes of `statement_timestamp()`
  (`23514`; Hassan L2). With the confirm-in-time CHECK this stops a back-dated `closed_at` from
  storing a late confirm; 5 minutes absorbs the skew between the application's `Clock` and the server.

Grants back it up with `UPDATE (status, confirmed_by_account_id, closed_at, cancel_reason, version)`
only (7).

**Definition changed (Q-K14):** the unit that revises or archives a definition, or changes a family's
membership of it, sets that definition's `open` request (found by the open partial unique) to
`cancelled` with `cancel_reason = 'definition-changed'`, by the same conditional update on `version`,
with audit `catalog.attribute-relaxation.cancelled`. It takes the definition root first, then the
request: the lock order of the confirm unit.

The confirm unit, in this order: lock the definition root (version check against
`definition_version`), update the request to `confirmed` (expected `version`), then apply the
relaxation: insert the definition's new revision with `relaxation_request_id` (`clear-material`), set
the root `archived` with `archived_by_request_id` (`archive`), or insert the family's new revision with
`relaxation_request_id` (`remove-from-family`); write the audit row with both account ids. The 3.5
triggers refuse each of those three changes without a `confirmed` request of the same definition and
kind (Hassan M2), and a request is used once (unique on each pointer). Lock order definition root → request (the request unit takes the same order), so
confirm and a second request cannot deadlock. The acting-as refusal is the use case's. Both ids are
account ids (pseudonymous, 9).

### 3.22 Seller categories and proposals (slice 23; built in categories C9a)

`seller_categories` (root): `id`; `seller_id`; `platform_parent_id` FK to `platform_categories`; `slug
text COLLATE "C"`, **unique `(market_id, seller_id, slug)`** (D 17.1); `status` CHECK `active`,
`promoted`, `merged`, `archived` (terminal once closed; guard trigger); `merged_into_id` FK to
`platform_categories`, CHECK `(status = 'merged') = (merged_into_id IS NOT NULL)`; `version`;
`created_at`. Unique `(market_id, id, seller_id)` (target of the shelf FK, 3.13). No root
`description`: the description is per locale. `seller_category_names`: PK `(market_id, category_id,
locale)`, `name` 1 to 120, `description` 1 to 1,000 or NULL (CA5); written once with the shelf (`SELECT,
INSERT` only; no use case changes or removes a name).

`category_proposals` (root): `id`; `seller_id`; `platform_parent_id` FK; `names jsonb` and
`descriptions jsonb` (locale to text, objects, `pg_column_size` capped at 16 KB and 64 KB);
`normalised_name` (the default-locale name, NFKC, case folded, Persian and Arabic yeh and kaf
unified; 1 to 120); `status` CHECK `pending`, `approved`, `rejected`, `cancelled`; `reason_code`
(prepared codes only: required for `rejected`, `seller-cancelled` or `permission-revoked` for
`cancelled`); `decided_by_account_id` (set exactly for `approved` and `rejected`), `decided_at` (NULL
iff pending); `created_seller_category_id` FK `(market_id, created_seller_category_id, seller_id)` →
`seller_categories`, CHECK `(status = 'approved') = (… IS NOT NULL)`; `version`; `created_at`. Guard
trigger: decided once from `pending`, version +1, immutable content, no delete.

Indexes: partial unique `category_proposals_pending_name_key` on `(market_id, seller_id,
platform_parent_id, normalised_name) WHERE status = 'pending'` (per seller: shelves are per seller);
it leads with `(market_id, seller_id)` under the same predicate, so it also serves the CAT-54 cap
count and the revocation handler (no second index); `(market_id, created_at, id) WHERE status =
'pending'` (the admin tab); `(market_id, seller_id, created_at, id)` (the seller's list, newest first).

The cap value is configuration, so not a constraint. The count runs in the proposing unit under the
seller's shelf lock (`catalog.lock-seller-shelves`, advisory class 1707), which also serialises
approvals (slug probe), shelf closes and an Offer moved onto a shelf of that seller; so the cap is
exact. This replaces the soft cap accepted as Q-K7.

The Offer column `offers.shelf_category_id` (3.13) arrives in three migrations (8.2): the column and
its key `NOT VALID` last in `20261112170000_catalog_seller_categories`; the key validated alone in
`20261112170001`; the partial index `(market_id, shelf_category_id) WHERE shelf_category_id IS NOT
NULL` built `CONCURRENTLY` alone in `20261112170002`.

### 3.23 `product_url_keys` (slice 22; CAT-12)

The SL-data 3.5 shape: `id`; `url_key text COLLATE "C"` (pattern of slugs, 2 to 120), **unique
`(market_id, url_key)`** (D 17.1); `product_id` FK; `state` CHECK `held`, `retired`; partial unique
`(market_id, product_id) WHERE state = 'held'`; `version`; `created_at`, `retired_at`. A retired key is
never reused. Migration 14 (slice 22; Q-K9 answered).

### 3.24 Import (slice 24; outline, superseded by 3.31)

**Superseded (2026-11-07, domain 14c):** the tables below were never migrated; the seller import is
built on 3.31. Kept for the record.

`import_jobs` (root): `id`; `seller_id`; `started_by_account_id`; `mode` CHECK `my-products`,
`sell-from-catalogue`; `error_strategy` CHECK `stop`, `skip`; `file_sha256 bytea` (32); `file_object_key`
(private, deleted with the job's retention); `state` CHECK `queued`, `running`, `finished`, `failed`;
row counters (`integer`, CHECK `>= 0`); `report_object_key`; `version`; `created_at`, `finished_at`.
**Partial unique `(market_id, seller_id) WHERE state IN ('queued', 'running')`**: one running job per
seller (brief s5). `import_job_errors` (insert-only): PK `(market_id, job_id, row_no, column_code)`,
`error_code`. No cell values are stored (the report file holds the neutralised cells). Designed in
full with slice 24.

### 3.25 AI (slices 25, 26; outline)

`ai_listing_suggestions` (built 2026-12-07, migration `20261207000000_catalog_ai_listing_suggestions`):
PK `(market_id, id)`; `tenant_id`; `product_id` (composite FK to `products`, `ON DELETE CASCADE`, so
the rows go with the product's working copy; no job deletes them yet: FE-20261207-ai-suggestion-purge);
`field_id` (CHECK `IN ('description')`); `suggestion_sha256 bytea` (32 bytes, CHECK);
`sentence_sha256 bytea[]` (not null, at most 100, no null element; the sentence fingerprints that
tell `ai-edited` from `typed`, D 13.1); `prompt_version text` (CHECK shape); `created_at`. Index
`(market_id, product_id, created_at DESC)` for the submit's read (latest 500). Grant: `SELECT,
INSERT` only (insert-only). The text itself is not stored (D 13.1: "id, field, hash, prompt
version"). `ai_claim_flags` (insert-only): PK `(market_id, revision_id,
field_id)`; `quotation text` (≤ 500); `content_hash` (the revision's); `created_at`. Designed with
slice 25 after `platform/ai` part 1.

### 3.26 `outbox`, `inbox`, `rate_counters`

`outbox` and `inbox`: exactly ID-data 3.1 and 3.8 with the module name (`outbox_type_check`
`^catalog\.[a-z0-9-]+\.v[1-9][0-9]*$`; `inbox_handler_check` `^catalog\.[a-z0-9-]+$`; unique
`(market_id, aggregate_id, aggregate_version)`; claim index `(market_id, event_id) WHERE published_at
IS NULL`). Aggregate types: `product`, `offer`, `platform-category`, `attribute-definition`,
`attribute-family`, `seller-category`, `category-proposal`, `product-image`, `import-job`, `platform-import`. Payloads ids,
codes, booleans (D 9.4). A unit writing n events for one aggregate raises its `version` by n, one version
per event in a fixed order; the unique key above is unchanged (Q-K3).

`rate_counters` (slice 4): the SL-data 3.11 shape (PK `(market_id, kind, key_hash)`, HMAC under this
module's rate-counter key, fixed window, `count >= 0`, reserve before the work, fail closed with
`access.unavailable`, hourly purge). Kinds, all in the CHECK from slice 4 (D 8.4): `draft-save.account.minute`,
`draft-save.account.day`, `claim-text-check.account.minute`, `claim-text-check.account.day` (30 and
1,000, Hassan L6; D 17.1 item 8), `submit.seller.hour`, `photo-upload.seller.day`,
`search.account.minute`, `import-start.seller.day`, `ai-suggest.seller.day`,
`reviewer-mail.market.hour`, `platform-import-check.account.hour`, `platform-import-check.account.day`, `platform-import-start.account.day` (domain 14a), `seller-import-check.seller.hour`, `seller-import-check.seller.day`, `import-photo.seller.minute`, `import-photo.seller.day` (domain 14c, 3.31), `add-sizes.account.hour`,
`category-propose.seller.day`, `ai-suggest.account.day`, `ai-suggest.account.minute`,
`ai-suggest.market.day`, `submit-preview.seller.minute`, `submit-preview.seller.day` (Offer approval
slice 7b) and `submit-preview-contact.seller.month`. The last is a mark, not a limit: a submit
preview that told the seller `contact-text` counts it, each use restarts its 30-day window, the
submit and the live edit only read whether it is open (`isOpen`, one primary-key read), and the purge
keeps it until 48 hours after its window closed (no catalog job runs the purge yet: FE-20261126-catalog-rate-counter-purge-job). The list in code is `RATE_COUNTER_KINDS`, checked
against the CHECK by a db spec. The bulk-approve cap of 50 (D 17.1 item 11) and the facade batch
limits are request validation: **no storage**.

### 3.27 `offer_owner_notices` (certification slice 15; request C-6; Hassan M1, Mojtaba N2)

One pending warning to the Owner of Offers whose badge rests on an expiring manufacturer
certificate. The handler of `product-certification-expiry-warning-due.v1` writes one row per Owner
in its inbox unit. The job `catalog.send-offer-owner-notices` sends each row and marks it in its
own unit. No address is stored; it is read from `identity` at send time.

- Columns: `id`, `market_id`, `tenant_id`, `source_event_id`, `product_certification_id`,
  `threshold_days` (1 to 366), `seller_id`, `type_code` (the tag CHECK), `offers` (> 0),
  `valid_until`, `state` (`pending`, `sent`, `skipped`, `failed`), `outcome` (`no-address`,
  `past-validity`, `send-failed`; set exactly for `skipped` and `failed`), `attempts` (>= 0),
  `next_attempt_at`, `created_at`, `settled_at` (set exactly when not `pending`).
- Unique `(market_id, source_event_id, seller_id, type_code)`: one row per event and Owner; a second
  write is `ON CONFLICT DO NOTHING`.
- Claim index `(market_id, next_attempt_at, id) WHERE state = 'pending'`.
- Grants `SELECT, INSERT, UPDATE (state, outcome, attempts, next_attempt_at, settled_at)`; no DELETE
  until a purge of settled rows lands (as 3.18).
- Migration `20261018220000_catalog_offer_owner_notices`, with `down.sql`.

### 3.28 `saved_filters` (Catalogue > Products saved views; domain 9.2d)

> **Dropped (migration `20261118150000_lists_drop_old_saved_filters`).** The filters live in `lists.saved_filters` (ADR-0049, `docs/modules/lists/notes.md`); the rest of this section is the history of the table and the rules it carried, which the shared table keeps.

A named saved view of an admin list: the tab, search, filters and sort, for one admin (`me`) or for
every admin of the Market who can see the list (`everyone`). Catalog owns the table because the
first list is the product list; `list_key` (`admin.catalog.products` today) lets another admin list
keep its views here without a migration (the application holds the list of known keys and each
list's document vocabulary). It is a preference, so a delete is physical and there is no history;
only filters shared with everyone are audited (domain 9.2d). The platform has no per-user
preference store to reuse (the command palette's pins and recents live in the browser), and a
filter shared with a whole Market needs a server-side home, so this is a new table.

- Columns: `id` (uuid, PK), `market_id`, `tenant_id`, `owner_account_id` (an identity account id,
  no foreign key: no cross-module reference), `visibility` (`me`, `everyone`), `list_key`, `name`,
  `payload` (jsonb), `position` (>= 1, per owner and list, set at insert), `created_at`,
  `updated_at` (>= `created_at`).
- CHECKs: Market and tenant code shapes; `visibility`; `list_key` is a dotted lower-case key of
  at most 64 characters; `name` is trimmed, 1 to 60 characters, no control character; `payload` is a
  JSON object of at most 2 KB. The payload's keys are **not** a CHECK: the application validates
  them on write against the list's closed document (`v`, `view`, optional `q`, `filters`, `sort`,
  `direction` for the product list) and reads them back through the same validation, so a document
  the vocabulary no longer accepts is left out of the list rather than served.
- Unique `(market_id, id)` (the Prisma target). Unique expression indexes, both case-insensitive:
  `saved_filters_owner_name_key (market_id, list_key, owner_account_id, lower(name))` (one name per
  owner and list, whatever the visibility; also the access path of "my filters") and
  `saved_filters_shared_name_key (market_id, list_key, lower(name)) WHERE visibility = 'everyone'`
  (the tabs of a list never repeat a shared name; also the access path of "the shared filters"). Two
  admins may keep the same private name.
- Caps are the application's, under `SERIALIZABLE` (the invariant spans rows, P 3.1 row 6): 50
  filters per owner and list, 20 shared with everyone per list and Market. Counts are over this
  table with the Market in `where`; both are well under one index page.
- Read path: `WHERE market_id = $1 AND list_key = $2 AND (owner_account_id = $3 OR visibility =
  'everyone')`, at most 140 rows, one statement per list read. The Prisma `OR` is two index
  ranges (the two uniques above).
- Grants as in section 7: no column grant on `payload`, `owner_account_id`, `list_key`,
  `position` or `market_id`; a different view is a new filter.
- Retention: none; a filter lives until its owner (or a holder of the share key, for a shared one)
  deletes it. An admin account's erasure leaves the id in the owner column (an identity id, not
  personal data on its own); a sweep of filters owned by erased accounts is open (14, O8).
- Migration `20261031110000_catalog_saved_filters` (reviewed by Mojtaba, 2026-10-31: signed off), with `down.sql`. A new,
  empty table; no lock beyond `CREATE TABLE`.
- Seller scope (migration `20261107150000_catalog_saved_filters_seller_scope`, domain 9.2e): nullable
  `seller_id uuid` (a sellers id, no foreign key; never changes after the insert, so no column
  grant) and `saved_filters_scope_check`: `(list_key LIKE 'seller.%') = (seller_id IS NOT NULL)`.
  The two name uniques gain a seller twin and the original two become partial on `seller_id IS NULL`:
  `saved_filters_seller_owner_name_key (market_id, seller_id, list_key, owner_account_id,
  lower(name)) WHERE seller_id IS NOT NULL` and `saved_filters_seller_shared_name_key (market_id,
  seller_id, list_key, lower(name)) WHERE visibility = 'everyone' AND seller_id IS NOT NULL`, so
  two stores never clash on a shared name. Index `(market_id, seller_id, list_key)` is the access
  path of a store's list. Existing rows are admin filters and keep NULL; the table is tiny, so the
  index swap is instant. `down.sql` deletes the seller rows, restores the two original uniques and
  drops the column. Seller document: `{v, view, q?, status?, categoryId?, paused?, typeCode?, sort,
  direction}` (the application validates it).

### 3.29 `platform_import_jobs`, `platform_import_rows` (admin Import products; domain 14a)

The job of an admin's CSV import of PLATFORM products and one result per data row of its file.
Migration `20261031120000_catalog_platform_import`, with `down.sql` (reviewed by Mojtaba, 2026-10-31; his B2 and
naming findings are applied below). `platform_import_rows.product_id` has **no foreign key** to
`products`, although both tables are in this schema: it is deliberate, because a draft product delete
(10.1) would otherwise conflict with the `platform_import_rows_added_check` of a row that remembers it,
and a row is a record of what the run did, not a reference to keep alive.

A running import stops when the admin who started it changes their own password or signs out elsewhere,
even though that admin's current session is kept: `identity.accounts.sessions_invalidated_at` (identity.md
3.x) is then later than the session's start, and `resumeAdmin` refuses the job's next step. This fails
closed and is intended; the admin starts the import again (Mojtaba S2; test in
`admin-job-identity-resolver.bulk.spec.ts`).

- `platform_import_jobs`: `id`, `market_id`, `tenant_id`, `started_by_account_id`,
  `started_by_session_id` (the identity the run resumes; no credential), `state` (`checked`,
  `queued`, `running`, `finished`, `stopped`, `discarded`), `format` (`csv`, `xlsx`), `file_label`
  (1 to 80 characters, cleaned by code, no control character), `file_key` (built from the Market and
  the id; object storage, ADR-0016: **the file is never in the database**), `file_sha256` (32 bytes;
  the run checks it before reading), `file_bytes` (1 to 10,485,760), `file_deleted_at`, `total_rows`
  (1 to 5,000), `ready_rows`, `error_rows`, `warning_rows` (`ready + error = total`),
  `ignored_columns` (jsonb: header and a certification flag), `start_as`, `skip_errors`, `to_import`
  (set together at the confirm), `added_rows`, `failed_rows`, `stop_reason` (`rate-limited`,
  `access-lost`, `pause-failed`, `file-missing`, `unexpected`; set exactly when `stopped`), `not_before`,
  `lease_until` (CHECK `(state = 'running') = (lease_until IS NOT NULL)`; `not_before` only on a `queued` job: CHECK `not_before IS NULL OR state = 'queued'`), `version`, `created_at`, `checked_at`, `started_at`,
  `finished_at` (set exactly when `finished` or `discarded`).
- `platform_import_rows`: PK `(market_id, job_id, row_number)` (row 2 to 5,002), `tenant_id`,
  `check_state` (`ready`, `error`), `issues` (jsonb, at most 12: severity, column, code, the cell
  shortened and cleaned), `summary` (jsonb: title, category, type, brand), `run_state` (`pending`,
  `added`, `failed`, `skipped`), `run_code`, `product_id`, `product_code` (set at the moment the
  product exists, so a retry never creates a second one). Composite FK to the job, `ON DELETE
  CASCADE`.
- Indexes: unique `(market_id, id)`; `platform_import_jobs_market_id_account_created_at_idx
  (market_id, started_by_account_id, created_at DESC)` (the admin's latest job); the partial unique
  `platform_import_jobs_market_id_account_running_key (market_id, started_by_account_id) WHERE
  state IN ('queued','running')` (one running import per admin; the twin of
  `import_jobs_market_id_seller_id_running_key`); `platform_import_jobs_market_id_queue_idx` (the
  run's claim order, partial on `queued`/`running`); `platform_import_jobs_market_id_file_purge_idx`
  (partial, `WHERE file_deleted_at IS NULL`). The run reads the `pending` rows by the rows' primary key (a
  range of at most 5,000 rows), so no partial index of `pending` rows exists.
- Grants (app role): `SELECT, INSERT, DELETE` on both; `UPDATE` only on the columns the flows change
  (job: state, choice, counts, stop reason, schedule, lease, version, timestamps, file deletion; rows:
  run state, code, product). Nothing else. No `TRUNCATE`.
- Growth and retention (Mojtaba B2). A 5,000-row job is about 2.4 MB (499 bytes a row, measured; an
  error-heavy file with 12 issues a row is several times that). Retention depends on the state:
  - **Discarded** (the admin discarded the check, a new upload replaced it, or its file went
    unconfirmed for 7 days): the job and its rows are deleted **as soon as the file is gone**, at
    discard or by the purge job at the latest. They are never read again.
  - **Finished and stopped**: the file 7 days after the check; the job and its rows 90 days after
    creation (the report stays available that long).
  - The purge works in units of **5 jobs** (at most 25,000 rows in one transaction), looped within a
    time budget of 30 seconds a run (hourly), so a backlog never becomes one long transaction.
  - A **daily cap** of 100 checks an account (`platform-import-check.account.day`, on top of 20 an
    hour) bounds the churn and the parser work of one account. Each new check discards the admin's
    previous unconfirmed one, which is then deleted at once, so an admin holds at most one
    unconfirmed check at a time. What stays is the confirmed work: 10 starts a day (14a), so at
    most 900 finished or stopped jobs per admin over the 90 days (about 2 GB at 5,000 full rows
    each), and only for admins who really run imports. The earlier worst case (480 discarded jobs a
    day kept 90 days, about 100 GB) no longer exists.
- `rate_counters` kinds `platform-import-check.account.hour`, `platform-import-check.account.day`
  and `platform-import-start.account.day` join the CHECK; `down.sql` deletes those counter rows
  before restoring the old CHECK.
- Reversible: `pnpm db:check-reversible` passes (up, down newest-first, up, no drift).

### 3.29-2 `platform_import_photos` (the photo step of the admin import; photo studio phase 3h)

Migration `20261211120000_catalog_platform_import_photos`, with `down.sql`. One row per picture the admin added to a **checked** import: `market_id`, `tenant_id`, `job_id`, `name_key` (the cleaned file name in lower case, 1 to 80 characters, no control character; the same key the rows' `summary.images` list holds), `bytes` (1 to 4 MiB: the upload cap) and `staged_at`. PK (market, job, name). Composite FK to `platform_import_jobs` with `ON DELETE CASCADE`. The picture is **not in the database**: it waits in private object storage under `catalog/import-photos/<MARKET>/<job id>/<sha-256 of the name_key>` (ids and a hash only, so a file name never reaches a path) until the run sends it through the ordinary product upload for each row that lists the name.

- Grants (app role): `SELECT, INSERT, DELETE`. No UPDATE: a replaced picture is the row deleted and inserted again. Not on the insert-only trigger list (5.1): the cascade and the purge remove it.
- `platform_import_rows.summary` (jsonb) gains an optional `images` array: the lower-case name keys the row lists, at most 8. Rows checked before 3h have none.
- Retention: the pictures and rows go with the job's file (the discard, a replaced check and the 7-day purge all call `ImportFileStore.delete`, which also removes the job's folder of pictures), and the rows with the job. At most 1,500 pictures and 400 MiB per job are held (use case caps; the raw size of one is at most 4 MiB). The raw upload of a picture is thus kept up to 7 days in this private folder, unlike a product photo upload (never kept); the photo that reaches the product is re-encoded by the upload pipeline as any other.
- Reversible: `down.sql` revokes and drops the table; the staged files are deleted by the purge first (`catalog.purge-platform-imports`).

### 3.30 `attribute_value_suggestions` (attributes package A5)

One row per seller's request for a value that a select or multi-select attribute does not offer.
Born `open` at version 1; an admin moves it once to `approved` (the value was added to the
attribute as its next revision; `option_code` names it), `mapped` (an existing value was chosen;
`option_code`) or `rejected` (`reject_reason`, the words the seller reads). Then one mail tells the
seller: the `notice_*` columns are the send marker of that one notice (`none` while open, then
`pending`, then `sent`, `skipped` or `failed`), so a failed send is tried again without touching
the decision. Not insert-only: only the decision and the notice marker change (guard trigger).
Nothing is deleted. The audit rows are `catalog.attribute-value-suggestion.suggested` and
`.decided` (ids and the outcome only: never the seller's text, the labels or the reason); an
approval also writes `catalog.attribute-definition.revised`.

`(market_id, id)` primary key; `tenant_id`; `definition_id` with `(market_id, definition_id)` →
`attribute_definitions`; `seller_id` (a Seller of `sellers`, no FK across modules); `product_id`
with `(market_id, product_id)` → `products`; `label` (the seller's own text in the Market's default
locale, 1 to 120 characters, trimmed, no control character; shown to admins only); `status`;
`option_code`; `reject_reason` (1 to 300 characters); `decided_by_account_id` (an `identity`
account, no FK) and `decided_at`; `notice_state`, `notice_attempts` (0 to 10),
`notice_next_attempt_at`; `version`; `created_at`.

- CHECKs: the Market and tenant formats; the label and reason shapes; the status and notice
  vocabularies; **decision shape** (`open` has no decision; `approved` and `mapped` name a value
  and the deciding admin and time; `rejected` gives a reason and the admin and time); an open
  suggestion has `notice_state = 'none'` and a decided one does not; only a `pending` notice has
  `notice_next_attempt_at`; `version >= 1`.
- **Partial unique** `attribute_value_suggestions_open_product_definition_key`
  `(market_id, product_id, definition_id) WHERE status = 'open'`: one waiting suggestion per field
  of a product (the seller's second request is `suggestion.already-open`).
- Indexes: `(market_id, status, created_at, id)` for the admin queue; `(market_id, seller_id,
  status)` for the per-seller cap (10 open); `(market_id, product_id)` for the product read and the
  submit gate; the partial `attribute_value_suggestions_notice_due_idx`
  `(market_id, notice_next_attempt_at, id) WHERE notice_state = 'pending'` for the notice job.
- Guard trigger `attribute_value_suggestions_guard()` (`BEFORE INSERT OR UPDATE OR DELETE`): a
  delete is refused; an insert is `open` at version 1 with no attempts and a `created_at` within
  five minutes of the statement; the identity columns and the label never change; the version
  rises by one; out of `open` the move is a decision whose notice starts `pending` and whose
  `decided_at` is within five minutes of the statement; a decided row never changes its decision;
  only a `pending` notice moves, and its attempts never go down. A no-truncate trigger
  (`reject_mutation`) refuses `TRUNCATE`.
- Grants: `SELECT`, `INSERT`, and `UPDATE` on `status`, `option_code`, `reject_reason`,
  `decided_by_account_id`, `decided_at`, `notice_state`, `notice_attempts`,
  `notice_next_attempt_at`, `version` only.
- Writes are conditional updates at the version read (`StaleAggregateError` when another admin
  decided first); the notice job's marker is one conditional update out of `pending`.
- A product with an open suggestion keeps the field empty. `FreezeRevision` reads
  `openAttributeCodesOfProduct` and, for a required field that is empty because of it, reports
  `attribute.suggestion-pending` instead of `attribute.required`.
- Reversible: `pnpm db:check-reversible` passes (`down.sql` drops the trigger functions and the
  table).

### 3.30a `topic_suggestions` (product tags package T5)

One row per seller's request for a tag (topic) the curated list does not have (john's decision 1,
24 Oct 2026). Same lifecycle and guard as 3.30: born `open` at version 1; an admin moves it once to
`approved` (a topic was created from it; `topic_id` names it), `mapped` (an existing active topic
was chosen; `topic_id`) or `rejected` (`reject_reason`); then one mail, with the `notice_*` send
marker. Only the decision and the notice marker change (guard trigger); nothing is deleted.
Approving or mapping never adds the tag to the product: the seller picks it, and the change goes to
review like every tag change. Audit rows: `catalog.topic-suggestion.suggested` and `.decided`
(ids and the outcome only: never the seller's text or the reason).

`(market_id, id)` primary key; `tenant_id`; `seller_id` (no FK across modules); `product_id` with
`(market_id, product_id)` → `products`; `label` (the seller's text, 2 to 40 characters) and
`label_key` (its `normaliseTopicTerm` form); `status`; `topic_id` with `(market_id, topic_id)` →
`topics`; `reject_reason`; `decided_by_account_id`, `decided_at`; `notice_*`; `version`;
`created_at`.

- **Partial unique** `topic_suggestions_open_seller_label_key` `(market_id, seller_id, label_key)
  WHERE status = 'open'`: a seller's second request for the same text is `suggestion.already-open`.
- At most 10 open per seller and no text a topic already uses (`takenTermKeys`) are use-case rules.
- Indexes: `(market_id, status, created_at, id)` for the admin queue; `(market_id, seller_id,
  status)`; `(market_id, product_id)`; the notice-due partial index. Grants as 3.30, with `topic_id`
  in place of `option_code`.

### 3.31 `seller_import_jobs`, `seller_import_rows`, `seller_import_photos` (seller Import; domain 14c)

The seller import of 14 as built by domain 14c. It **replaces the outline of 3.24** (`import_jobs`,
`import_job_errors`, never migrated). Same shape and conventions as 3.29, keyed by seller. One
migration `<timestamp>_catalog_seller_import` with `down.sql` (drops the three tables and restores the
`rate_counters` CHECK after deleting the new kinds' rows). `seller_id` has no FK (other schema, ids
only); `product_id`, `offer_id` and `image_id` have **no FK**, for 3.29's reason (a draft product
delete, 10.1, and a photo delete must never conflict with a row that remembers what the run did).

- `seller_import_jobs`: `id`, `market_id`, `tenant_id`, `seller_id`, `started_by_account_id`,
  `started_by_session_id` (the identity `resumeSeller` resumes; no credential), `mode` CHECK
  (`my-products`, `sell-from-catalogue`), `state` (as 3.29: `checked`, `queued`, `running`,
  `finished`, `stopped`, `discarded`), `format` (`csv`, `xlsx`), `file_label`, `file_key`
  (`catalog/seller-imports/<MARKET>/<id>`, built by code), `file_sha256` (32 bytes), `file_bytes`
  (1 to 10,485,760), `file_deleted_at`, `total_rows` (1 to 5,000), `ready_rows`, `error_rows`,
  `warning_rows` (`ready + error = total`), `group_count` (1 to `total_rows`), `ignored_columns`
  (jsonb: header and a mark `certification`, `elsewhere` or none), `skip_errors`, `to_import` (set
  together at the start), `created_rows`, `updated_rows`, `unchanged_rows`, `failed_rows` (CHECK
  `>= 0`), `stop_reason` CHECK (`rate-limited`, `access-lost`, `seller-not-eligible`, `file-missing`,
  `unexpected`; set exactly when `stopped`), `ended_at` (exactly when `stopped`: the start of the
  7-day photo window of a stopped job; cleared by a resume), `not_before` (only on `queued`),
  `lease_until` (exactly when `running`), `last_turn_at` (the end of the job's last turn; the
  round-robin claim orders by it, never-run first), `version`, `created_at`, `checked_at`, `started_at`, `finished_at` (exactly when
  `finished` or `discarded`). No price, cost or stock column (the "no money or stock column" name
  test of section 1 covers these tables).
- `seller_import_rows`: PK `(market_id, job_id, row_number)` (as 3.29), `tenant_id`,
  `group_row` (the row number of its group's first row, `<= row_number`), `check_state` (`ready`,
  `error`), `plan` (`create`, `update`; NULL iff `error`), `issues` (jsonb array, at most 12, as
  3.29), `summary` (jsonb object: SKU, title, product code, type and option labels, each cut and
  cleaned as 3.29; **never an ignored or price cell**), `run_state` (`pending`, `created`,
  `updated`, `unchanged`, `failed`, `skipped`), `run_code`, `product_id`, `offer_id`,
  `product_code` (set the moment the product or Offer exists, on every row of the group in one
  statement). CHECK: `run_state IN ('created','updated','unchanged')` implies `offer_id IS NOT
  NULL`. Composite FK to the job, `ON DELETE CASCADE`.
- `seller_import_photos`: PK `(market_id, job_id, name_key)` (`name_key` the cleaned label in lower
  case, 1 to 80 characters), `tenant_id`, `product_id`, `image_id` (null while the name is reserved and the upload runs; set once), `added_at`. One
  row per photo added by the photo step, inserted as a reservation before the upload and deleted
  when the upload fails (the `import.photo-already-added` guard and the per-job count). Composite FK to the job, `ON DELETE CASCADE`. No bytes and no object key: the photo is an
  ordinary `product_images` row (3.19).
- Indexes: unique `(market_id, id)`; `seller_import_jobs_market_id_seller_created_at_idx (market_id,
  seller_id, created_at DESC)` (the seller's list and latest job); `seller_import_jobs_market_id_account_created_at_idx
  (market_id, started_by_account_id, created_at DESC)`; partial unique
  `seller_import_jobs_market_id_seller_running_key (market_id, seller_id) WHERE state IN
  ('queued','running')` (one running import per seller; it also serialises two starts, so the daily
  row sum is read under it); partial unique `seller_import_jobs_market_id_account_checked_key
  (market_id, started_by_account_id) WHERE state = 'checked'` (one unconfirmed check per account,
  enforced by the database and not only by the discard in the check's unit; Mojtaba M1);
  `seller_import_jobs_market_id_seller_started_at_idx (market_id, seller_id, started_at) WHERE
  started_at IS NOT NULL` (the 24-hour sum of `to_import`, at most 5 starts a day, so a few rows;
  Mojtaba M2); `seller_import_jobs_market_id_queue_idx (market_id, last_turn_at NULLS FIRST, created_at, id)` and `..._file_purge_idx` as 3.29. Rows are
  read by primary-key range, as 3.29.
- Grants (app role): `SELECT, INSERT, DELETE` on the three tables; `UPDATE` on jobs only `(state,
  file_deleted_at, skip_errors, to_import, created_rows, updated_rows, unchanged_rows, failed_rows,
  stop_reason, ended_at, not_before, lease_until, last_turn_at, version, started_at, finished_at)` and on rows only
  `(run_state, run_code, product_id, offer_id, product_code)`; on photos only `(image_id)`. No `TRUNCATE`.
- `rate_counters` kinds `seller-import-check.seller.hour`, `seller-import-check.seller.day`,
  `import-photo.seller.minute`, `import-photo.seller.day` join the CHECK (`import-start.seller.day`
  is already there).
- Growth and retention (Mojtaba M4). About 500 bytes a row (3.29's measure). The daily cap of
  10,000 rows per seller and the 90-day retention bound one seller at about 900,000 rows (about
  450 MB) in the worst case, and only for a seller who really imports that much every day; an
  unconfirmed check is at most one per account and is deleted as soon as its file is gone (7 days,
  or at once when discarded or replaced). Photos rows: at most 2,000 a day per seller, tens of
  bytes each. The purge `catalog.purge-seller-imports` works in units of 5 jobs within 30 s
  (10.3, 10.4).
- `seller_import_photos` is not on the insert-only trigger list (5.1): the purge removes it by the
  job's cascade, and the narrow `UPDATE (image_id)` grant is its guard (Mojtaba M5).
- Reversible: `pnpm db:check-reversible` passes (up, down newest-first, up, no drift).

### 3.32 `missing_details_emails` ("Email sellers" of the Missing details report; attributes package A4-4)

One row per seller and product an admin asked to fill in required details: the primary key `(market_id, seller_id, product_id)` is the 7-day limit (a guarded update claims the pair again only when the earlier request was sent more than 7 days ago or did not reach the seller; a request still pending is never replaced), and the rows with `state = 'pending'` are the queue the job `catalog.send-missing-details-emails` reads, one English mail per seller. The row keeps what the mail says (`seller_name`, `product_name`, `missing_labels` as English names), so the job reads no catalog table; no address is stored. `state` is `pending`, `sent`, `skipped` or `failed`; at most 10 attempts, 3 used. The request is audited as `catalog.missing-details-email.requested` (seller id, counts). `outcome` is tied to the state by a CHECK (`skipped` with `no-address`, `failed` with `send-failed`). Index: one partial index on the pending rows `(market_id, requested_at, seller_id, product_id) WHERE state = 'pending'` (hand-written, so the queue scan needs no sort); no index on the sent rows. Retention: rows are never deleted and there is one per seller and product, so size follows the catalog, not time; a pair asked again after 7 days (or after a skip or failure) replaces its row and resets `attempts`. PII: `seller_name` may be a sole trader's name and `requested_by` is an admin account id; no address is stored. The mail is at-least-once: a run that outlives its lock can send twice (follow-up: a send lease). Migration `20261113010000_catalog_missing_details_emails`, with `down.sql`.

### 3.32a `offer_sell_unit_switches` (was-price days, migration `20261225189700_was_price_days_on_sale`)

The history of `offer_sell_units.selling`, for "how many days was this unit on sale at this price".

| Column | Type | Null | Notes |
|---|---|---|---|
| `offer_id`, `variant_id` | `uuid` | no | With `market_id` the foreign key to `offer_sell_units`, RESTRICT |
| `unit_version` | `integer` | no | `offer_sell_units.version` of the change: the order of the changes. CHECK `>= 1` |
| `selling` | `boolean` | no | The state from `changed_at` on |
| `changed_at` | `timestamptz(6)` | no | `offer_sell_units.updated_at` of the change |

- Primary key `(market_id, offer_id, variant_id, unit_version)`; it serves the only read.
- Two triggers on `offer_sell_units` write it (SECURITY INVOKER): after an insert that starts off, and after an update that turns the switch. So a node of the previous release writes it too, and a new SKU writes no row. No row at all means selling all the time.
- `SELECT, INSERT` only. The rows go with the sell unit, which is never deleted; they name no seller.
- Backfill: a unit that was off at the migration is off since its last change; what was before is not known and counts as on.
- More than 200 changes of a unit's switch, or of its Offer, since the asked day leave the unit out of the answer: buyers' pages ask, and a seller can write changes at will.

### 3.33 `category_product_move_jobs`, `category_product_move_items` (Move products; categories C5a)

Migration `20261116230000_catalog_move_products_job`. One job moves every published product of a
platform category to another; one item per product of the job. Notes from the C5a review:

- Item write order. An item is inserted `pending` with `revision_id` NULL (the once-per-product
  guard, `ON CONFLICT DO NOTHING` so a duplicate never aborts the unit), and turned `moved` with
  the revision id after the `category-override` revision row is written, in the same unit. The
  composite FK to `product_revisions` is not deferrable, so the revision must exist first.
- Counters. `moved/skipped/failed_count` are counted from the items by state whenever the cursor
  moves, when the pass ends and at the end; each is `>= 0`. A `pending` item that was committed
  (a product unit that ended without its revision; the run never does this) counts as failed, and
  `finish` turns it `failed` (re-review N2), so no handled product drops out of the counters. There
  is no bound by `total_count`: the total is the count at the start (a display snapshot), and a
  product published into the source while the pass runs is handled too. The progress read shows
  `max(total, moved + skipped + failed)` as the total.
- Keyset cursor (N3). The scan reads products with `id > cursor_product_id`. A product published
  into the source during a run with an id below the cursor is not seen by that job; the admin
  starts another job for it (the impact read still counts it).
- One product pass (re-review N1). `scan_outcome` (`done` | `failed`, NULL until then, never on a
  queued job; CHECK) is written once, under the lease, when the scan first finds no product left
  (`done`) or the tree cannot be read (`failed`). A later turn only drains seller notices and ends
  the job in that state; it never scans products again, so a product published into the source
  while the job waits for an email is not moved in the starting admin's name.
- No indexes on the item FKs to `products` and `product_revisions` (N4): items are never deleted
  and neither are those parents (RESTRICT, insert-only revisions), so no delete has to find items
  by them. The partial index `..._market_id_job_id_unnotified_idx` serves the seller-notice scan.
- Seller email is at-least-once: the send comes before the mark. A job stays `running` until every
  moved item's email is sent (`seller_notified_at`) or given up (`notice_failed_at`; never both,
  CHECK). A failed send (or address read) records `notice_attempts` and `notice_next_attempt_at`
  (5, 10, 20, 40 minutes after the failures); the fifth failed attempt gives the email up with an
  error log, so a send that always fails keeps the job open, and its source blocked, for about 75
  minutes at most (re-review N1). The partial index `..._unnotified_idx` holds only open notices
  (`state = 'moved'`, neither sent nor given up); a waiting retry is filtered by its time.
- Retention (N7). Jobs and items are kept as the audit trail of a bulk publish (no DELETE grant).
  They grow by one row per moved product. If that becomes material, a later change archives old
  finished jobs.
- Lock note (N1). The `product_revisions` kind-CHECK swap runs its VALIDATEs in the migration's one
  implicit transaction, under the ACCESS EXCLUSIVE lock of the DROP/ADD CONSTRAINT. This is fine at
  today's size. A large environment would move the VALIDATEs to a second migration file (8.2).

## 4. What is never stored

| Never | Instead |
|---|---|
| A price, special price, Cost, stock, quantity or "sellable now" | `pricing`, `inventory`; composed at read time (ADR-0024 d5). Column-name test (1) |
| A `ClaimDecision` as an authorisation; an "allowed" flag | The tag copy restricts only (ADR-0028 d3); `active` needs a fresh decision (D 5.2) |
| Badge data on a `pending-publish`, `rechecking` or `suspended` tag; a `pending-publish` tag selectable by a handler | CHECKs of 3.15 |
| The raw upload after intake; an original with metadata; the client's file name | Master only (3.19, M2) |
| A seller's access state, may-sell, allowed types, store name | Read live from `sellers` (D 9.6) |
| A per-variant SKU | One `sellerSku` per Offer (3.13) |
| Free text in `outbox`, `inbox`, `audit_log`, logs | Ids and codes (D 11.2) |
| AI suggestion text | Hash and prompt version only (3.25) |
| A "category path" copy on revisions | Category ids per revision; the path is resolved on the live tree (D 4.6) |

## 5. Invariants the database does not carry

| Invariant | Why not a constraint | Enforced by |
|---|---|---|
| State transitions of products, revisions, Offers, tags (D 4, 5.3) | Transitions | Aggregates under the root version; the variant guard is the exception (3.2) |
| An Offer is `listed` only while its product is `published` | Cross-table | Every product transition out of `published` writes the Offer cause or deletes or moves the Offer in the same unit (D 4.1, 4.4); a `test:db` case per transition |
| A SELLER product accepts only its owner's Offer (CAT-40) | Owner changes at promotion | `Offer.create` guard |
| ≥ 1 platform category, ≥ 1 clean image, completeness per locale | Cross-row, configuration | Submit guard |
| A Configurable product has ≥ 1 non-retired variant; at most `maxVariantsPerProduct` non-retired variants (D 17.1 item 12) | Cross-row; the limit is Market configuration (AU 100, ZZ 3) | Count in the save, submit and publish units under the product version (A16: index range on the existing unique, 0.06 ms). No CHECK or trigger: a database backstop would need the Market value; the product version already serialises every writer of the product's variants |
| `copy_revision_published` is true exactly when the named revision was published | Cross-table | Writer; reconciliation joins the decision table (3.15), so a wrong flag is repaired within a day |
| The required checks are the right set for the revision | Server derivation (D 8.3a) | Approve use case; the database holds `required ⊆ confirmed` |
| Tags of a category subtree marked `rechecking` in the move unit (M1) | Cross-table bulk write | Use case (A10); bounded by `catalog.maxCategoryChangeTags` (Q-K4) |
| Ids of other modules exist | Other schemas | Facades |
| No claim word in any stored text, drafts included | Matcher in `certification` | Use cases (D 6.1) |
| One proposal cap per seller | Configuration, counted under the seller lock | Exact (3.22; was the Q-K7 soft cap) |

### 5.1 Triggers

```sql
CREATE FUNCTION "catalog"."reject_mutation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'catalog.%: append-only, % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END; $$;
-- Per insert-only table <t>, in the migration that creates it:
CREATE TRIGGER "<t>_no_update_delete" BEFORE UPDATE OR DELETE ON "catalog"."<t>"
  FOR EACH ROW EXECUTE FUNCTION "catalog"."reject_mutation"();
CREATE TRIGGER "<t>_no_truncate" BEFORE TRUNCATE ON "catalog"."<t>"
  FOR EACH STATEMENT EXECUTE FUNCTION "catalog"."reject_mutation"();
```

Insert-only tables: `platform_category_revisions`, `platform_category_revision_names`,
`attribute_definition_revisions`, `attribute_definition_revision_options`,
`attribute_family_revisions`, `product_revisions`, `product_revision_texts`,
`product_revision_categories`, `product_revision_variants`, `product_revision_images`,
`product_revision_decisions`, `offer_history`, `offer_tag_history`, `offer_publication_decisions`,
`product_image_renditions`,
`ai_claim_flags`.

Other trigger functions (no grant, platform.md 10.2). **Rules for every catalog function** (Ali's
Q-K8 ruling, applied to all of them): `SECURITY INVOKER`; `SET search_path = pg_catalog, pg_temp` on
the function and every name schema-qualified; no dynamic `EXECUTE`; no `SECURITY DEFINER`. The
functions: `product_variants_guard()` (3.2), `product_revision_variants_not_retired()` (3.10),
`platform_categories_no_cycle()` (3.4), `attribute_relaxation_requests_guard()` (3.21),
`relaxation_confirmed()`, `attribute_definition_revisions_relaxation()`,
`attribute_definitions_archive_relaxation()`, `attribute_family_revisions_relaxation()` (3.5),
`offer_tags_change_seq()`, `offer_tags_history_present()` (3.15), `product_images_delete_guard()`
(3.19). Trigger functions are SQL inside the database, not application raw SQL, so they are outside
ADR-0030's list (Q-K8, ruled by Ali, closed). The bodies below were run on the throwaway cluster of
11; the migration copies them verbatim.

```sql
-- 3.4: no cycle; refuses at the depth cap instead of passing silently (Ali, Q-K8)
CREATE FUNCTION "catalog"."platform_categories_no_cycle"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE cur uuid := NEW.parent_id; depth integer := 0;
BEGIN
  WHILE cur IS NOT NULL LOOP
    IF cur = NEW.id THEN
      RAISE EXCEPTION 'catalog.platform_categories: cycle' USING ERRCODE = 'check_violation';
    END IF;
    depth := depth + 1;
    IF depth >= 64 THEN
      RAISE EXCEPTION 'catalog.platform_categories: depth cap 64 reached' USING ERRCODE = 'check_violation';
    END IF;
    SELECT c.parent_id INTO cur FROM "catalog"."platform_categories" c
     WHERE c.market_id = NEW.market_id AND c.id = cur;
  END LOOP;
  RETURN NEW;
END; $$;
CREATE TRIGGER "platform_categories_no_cycle" BEFORE INSERT OR UPDATE OF "parent_id"
  ON "catalog"."platform_categories" FOR EACH ROW EXECUTE FUNCTION "catalog"."platform_categories_no_cycle"();

-- 3.2: the Simple-variant rule of Q-K15 inside the guard (excerpt; the rest as 3.2)
  IF NEW.state = 'retired' AND OLD.state <> 'retired' AND NEW.variant_model = 'single' THEN
    SELECT p.status INTO p_status FROM "catalog"."products" p
     WHERE p.market_id = NEW.market_id AND p.id = NEW.product_id;
    IF p_status IS DISTINCT FROM 'discarded' THEN
      RAISE EXCEPTION 'catalog.product_variants: a single variant is retired only with a discarded product'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

-- 3.21
CREATE FUNCTION "catalog"."attribute_relaxation_requests_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'catalog.attribute_relaxation_requests: DELETE is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'catalog.attribute_relaxation_requests: a closed request never changes' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.id, NEW.market_id, NEW.tenant_id, NEW.definition_id, NEW.definition_version, NEW.kind, NEW.family_id,
      NEW.requested_by_account_id, NEW.requested_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.id, OLD.market_id, OLD.tenant_id, OLD.definition_id, OLD.definition_version, OLD.kind, OLD.family_id,
      OLD.requested_by_account_id, OLD.requested_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'catalog.attribute_relaxation_requests: immutable column changed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'catalog.attribute_relaxation_requests: version must rise by one' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status <> 'open' AND (NEW.closed_at < statement_timestamp() - interval '5 minutes'
                            OR NEW.closed_at > statement_timestamp() + interval '5 minutes') THEN
    RAISE EXCEPTION 'catalog.attribute_relaxation_requests: closed_at outside tolerance' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END; $$;

-- As built (migration 20261102200000, after the A2 reviews) the guard above also runs on INSERT
-- (a new row is open at version 1), the revision trigger below also requires author_account_id =
-- the confirmer and skips a draft, attribute_definitions_guard refuses moves into draft, out of
-- archived and of the published pointer backwards, and relaxation_confirmed() is executable by
-- mondapac_app only. The migration is the reference for those bodies.
-- 3.5 (Hassan M2): helper and the definition-revision trigger; the archive and family triggers follow
-- the same shape (family: EXCEPT of the codes of the current and the new `groups`, joined to
-- definitions by (market_id, code) and to their current revision, `WHERE material`)
CREATE FUNCTION "catalog"."relaxation_confirmed"(p_market varchar, p_request uuid, p_definition uuid, p_kind text)
  RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM "catalog"."attribute_relaxation_requests" r
    WHERE r.market_id = p_market AND r.id = p_request AND r.definition_id = p_definition
      AND r.kind = p_kind AND r.status = 'confirmed');
$$;
CREATE FUNCTION "catalog"."attribute_definition_revisions_relaxation"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE prev_material boolean;
BEGIN
  SELECT r.material INTO prev_material
    FROM "catalog"."attribute_definitions" d
    JOIN "catalog"."attribute_definition_revisions" r
      ON r.market_id = d.market_id AND r.id = d.published_revision_id
   WHERE d.market_id = NEW.market_id AND d.id = NEW.definition_id;
  IF prev_material AND NOT NEW.material THEN
    IF NEW.relaxation_request_id IS NULL OR NOT "catalog"."relaxation_confirmed"(
         NEW.market_id, NEW.relaxation_request_id, NEW.definition_id, 'clear-material') THEN
      RAISE EXCEPTION 'catalog.attribute_definition_revisions: clearing material needs a confirmed clear-material request'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.relaxation_request_id IS NOT NULL THEN
    RAISE EXCEPTION 'catalog.attribute_definition_revisions: a relaxation request names only a material clearing'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END; $$;

-- 3.15: every change of status or copy has its history row, checked at commit
-- (slice 8 review: the copy columns, Mojtaba F1, Hassan M4; as in migration 20261017140000)
CREATE FUNCTION "catalog"."offer_tags_history_present"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE cur record;
BEGIN
  SELECT t.status, t.change_seq, t.basis, t.certificate_kind, t.certificate_id,
         t.certificate_version_id, t.issuer_id, t.policy_revision_id, t.copy_revision_id
    INTO cur FROM "catalog"."offer_tags" t
   WHERE t.market_id = NEW.market_id AND t.id = NEW.id;
  IF cur.change_seq <> NEW.change_seq THEN RETURN NULL; END IF;  -- a later change in the unit checks itself
  IF NOT EXISTS (SELECT 1 FROM "catalog"."offer_tag_history" h
                  WHERE h.market_id = NEW.market_id AND h.tag_id = NEW.id
                    AND h.change_seq = cur.change_seq AND h.to_status = cur.status
                    AND h.basis IS NOT DISTINCT FROM cur.basis
                    AND h.certificate_kind IS NOT DISTINCT FROM cur.certificate_kind
                    AND h.certificate_id IS NOT DISTINCT FROM cur.certificate_id
                    AND h.certificate_version_id IS NOT DISTINCT FROM cur.certificate_version_id
                    AND h.issuer_id IS NOT DISTINCT FROM cur.issuer_id
                    AND h.policy_revision_id IS NOT DISTINCT FROM cur.policy_revision_id
                    AND h.copy_revision_id IS NOT DISTINCT FROM cur.copy_revision_id) THEN
    RAISE EXCEPTION 'catalog.offer_tags: status or copy change without its offer_tag_history row'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE CONSTRAINT TRIGGER "offer_tags_history_present"
  AFTER INSERT OR UPDATE OF "status", "basis", "certificate_kind", "certificate_id",
    "certificate_version_id", "issuer_id", "type_revision_id", "policy_revision_id",
    "valid_until", "copy_revision_id"
  ON "catalog"."offer_tags"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "catalog"."offer_tags_history_present"();

-- 3.19 (Hassan L3)
CREATE FUNCTION "catalog"."product_images_delete_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.state NOT IN ('received', 'scanning', 'clean', 'refused') THEN
    RAISE EXCEPTION 'catalog.product_images: DELETE of a % image is not allowed', OLD.state
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END; $$;
```

## 6. Access paths

Volume assumption (planning ceiling, one Market; ZZ at a quarter): 2×10⁴ sellers; 5×10⁴ PLATFORM and
2×10⁵ SELLER products; 6×10⁵ variants; 7.8×10⁵ revisions (about 3 per product); 1.2×10⁶ revision
category rows; 4×10⁵ Offers, of which 50 PLATFORM products carry 1,000 Offers each; 2.5×10⁵ tags
(60% of Offers, 2% suspended, 1% rechecking); 2,000 platform categories (20 roots, 3 levels).
Measured on these numbers (11).

### 6.1 Named queries

| # | Query (D) | Shape | Index |
|---|---|---|---|
| A1 | `offerSellUnits` (≤ 200; D 9.1) | `offers` by `(market_id, id) = ANY`; then `product_variants` by `(market_id, product_id) = ANY` with `state <> 'retired'` | Unique `(market_id, id)`; unique `(market_id, product_id, id)` |
| A2 | `offerListings` (≤ 200 keys; D 9.1) | Five statements: Offers joined to products (published, `listed`); names by `(market_id, revision_id, locale)`; revision variants by `(revision_id, variant_id)`; primary image by `(revision_id, position = 1)`; tags by `offer_id = ANY` (anonymous: `status = 'active'` in the predicate) | PKs; tag partial unique |
| A3 | `offerTaxCategories` (≤ 200) | Offers → products → `product_revisions` by PK | PKs |
| A4 | `CatalogReferences` (≤ 100) | `products` by id; `product_variants` by product; `platform_categories` by id | PKs, uniques |
| A5 | Seller product list (D 9.1 read target), keyset 25 | `products WHERE market_id AND owner_seller_id = $s ORDER BY created_at DESC, id DESC`, name of the published or pending revision | Partial `(market_id, owner_seller_id, created_at, id) WHERE owner_seller_id IS NOT NULL` |
| A6 | Review queue, oldest first, page 50 (D 9.2a) | Two keyset sources merged in code: products `WHERE pending_revision_id IS NOT NULL ORDER BY pending_submitted_at, id`; Offers `WHERE status = 'pending-first-publish' ORDER BY submitted_at, id`; 50 from each, merged, cut to 50 | Partial `(market_id, pending_submitted_at, id) WHERE pending_revision_id IS NOT NULL`; partial `(market_id, submitted_at, id) WHERE status = 'pending-first-publish'` |
| A7 | Publish fan-out (D 5.4): Offers of a product, keyset 100; M1 marking of their tags | `offers WHERE market_id AND product_id = $p AND status <> 'deleted' AND id > $c ORDER BY id LIMIT 100`; one `updateMany` on `offer_tags` with `offerId in (…)` | `(market_id, product_id, id) WHERE status <> 'deleted'`; tag partial unique |
| A8 | Category tree and paths (D 4.6, 5.1) | Whole Market tree, cached in process by `category_trees.version` | Sequential read of the Market's rows; `category_trees` PK |
| A9 | Category re-ask selection: published products under a subtree (ids computed from A8) | `product_revision_categories WHERE market_id AND category_id = ANY($subtree)` joined to `products` on `published_revision_id` | `(market_id, category_id, revision_id)`; products partial unique on `published_revision_id` |
| A10 | M1 marking in the category unit; `platform-category.impact` counts (D 9.2a) | A9 → Offers → tags (`updateMany` or `count`); the unit counts first and refuses with `category.impact-too-large` above the Market's `catalog.maxCategoryChangeTags` (AU 50,000, ≈ 8 s by the measured 1.7 s per 11,242; test Market 10). Market configuration, no column or table (Q-K4) | A9, A7 |
| A11 | Certification-event selection (D 5.5) | Offers whose tags name a certificate, submission or seller, keyset by `offer_id` (`GROUP BY offer_id ORDER BY offer_id LIMIT 50`); issuer and (type, unsettled) with their handlers | 3.15 partial indexes ending in `offer_id` |
| A12 | Offers tab of a product, page 50 by `first_published_at` (D 9.2a) | A7's index range, sorted in memory (at most ~10³ Offers per product today) | A7's index; a `(…, first_published_at, id)` index only when a product passes 10⁴ Offers |
| A13 | OFR-03 search, admin search, similar products (≥ 3 characters; D 9.2) | `product_revision_texts.name ILIKE $q` joined to `products` (published, scope, not retired) | **GIN trigram on `name`** (Option A of 6.2) |
| A14 | Rescan (D 6.4) | Keyset over `products` with `published_revision_id IS NOT NULL` by id, texts by PK | PKs; the published-revision partial unique |
| A15 | Reconciliation (D 5.6) | `offer_tags WHERE market_id AND status NOT IN ('removed', 'pending-publish') ORDER BY evaluated_at, id` keyset 100 | `(market_id, evaluated_at, id)` partial |
| A16 | Variant limit count (D 4.2) | `count(*) FROM product_variants WHERE market_id AND product_id = $p AND state <> 'retired'` | Unique `(market_id, product_id, id)`: a range of ≤ 100 + retired rows (0.06 ms). No new index |
| A17 | Offer history, tag history, revision list of a product | `(market_id, offer_id, occurred_at)`; unique `(market_id, product_id, revision_no)` | As listed |
| A18 | Takedown, master retention: revisions using an image | `product_revision_images (market_id, image_id)` | 3.11 |
| A19 | One Offer per (seller, product); SKU per seller; Import update key | Partial uniques of 3.13; `option_key` unique of 3.10 | As listed |
| A20 | Outbox claim; inbox | PM1, PM4 | ID-data 3.1, 3.8 |
| A22 | Prune abandoned drafts (D 4.1) | `product_working_copies WHERE market_id AND last_saved_at < $now - 180 d ORDER BY last_saved_at, product_id` keyset 100, joined to `products` by PK with `status = 'draft'` | `(market_id, last_saved_at, product_id)` (3.6). Not measured: a range scan over the oldest saves |
| A21 | Relaxation expiry job and PA7 "Waiting for you" (`attribute-relaxations.list-open`, D 8.2) | `WHERE market_id AND status = 'open' AND expires_at < $now` (job) / `> $now ORDER BY expires_at, id` (list); definition code, name and version by PK batch | `(market_id, status, expires_at, id)` (3.21). Not measured: ≤ 10² rows per Market a year |

**Not added, on purpose:** any index on `jsonb` columns (descriptions, attribute values, badge data:
nothing queries inside them); an index on `product_revisions (market_id, product_id, submitted_at)`
(revisions are read through pointers and the revision-number unique); a materialised category path
column (A8 makes it unnecessary at 2,000 categories and would turn a move into a subtree rewrite); a
`(market_id, scope, status)` index for the admin product list (served by A13 or a keyset by id until
a measured need); a per-locale index on names (A13 covers all locales).

### 6.2 Name search: trigram or not (a trade-off)

| Option | For | Against |
|---|---|---|
| **A (recommended).** `pg_trgm` in the `extensions` schema (the SL-data 9.2 pattern of `btree_gist`, platform PR, Ali and Hassan; no `USAGE` for `mondapac_app`) and `GIN (name extensions.gin_trgm_ops)` on `product_revision_texts` | Measured: a no-hit search drops from 310 ms (parallel sequential scan of 7.8×10⁵ names) to 0.09 ms; a common prefix from 50 ms to 25 ms. Prisma `contains` with `mode: 'insensitive'` emits `ILIKE`, which the index serves in a custom plan (platform.md 10.9) | A second extension under the 10.5 guard amendment; 25 MB index (10% of the heap) and slower revision inserts (one row per locale per submit: negligible). The opclass must be schema-qualified |
| B. No index until the platform catalogue grows | No extension | 310 ms worst case at the ceiling breaks the 200 ms target for a seller-facing search; fine at launch volume (≤ 10⁴ revisions: under 5 ms) |

**Decided: A** (Ali, 2026-10-07), on these conditions, following the `btree_gist` pattern (SL-data
9.2):
- the extension comes in **its own platform migration PR**, a shared file announced on the board
  before work starts (CLAUDE.md rule 13), before catalog migration 7;
- `CREATE EXTENSION pg_trgm SCHEMA extensions`; the PR does **not** create the `extensions` schema
  (it exists from the `btree_gist` migration); no `USAGE` on `extensions` for `mondapac_app`;
- its `down.sql` drops only the extension;
- Kazem confirms the managed provider supports `pg_trgm`; Hassan reviews the PR; platform.md 10.5
  guard 1 maps the extension (one more entry in the `btree_gist` amendment);
- catalog migration 7 creates `GIN (name extensions.gin_trgm_ops)`, and a `test:db` case shows the
  index **in use when the query runs as `mondapac_app`** (`EXPLAIN` of the A13 shape names the index).
  Expected because `ILIKE` is a `pg_catalog` operator and the index calls its opclass functions without
  a privilege check; not yet measured as `mondapac_app`, so the test is what proves it.

### 6.3 Raw SQL (ADR-0030; D 17.1 item 7): none

Prisma suffices for every catalog read and write; catalog adds **no** entry to the ADR-0030 list:

| Candidate (D 16.2) | Why Prisma suffices |
|---|---|
| Category subtree | The tree is loaded whole (A8: 2,000 rows, 0.6 ms) and walked in memory; no recursive CTE in the application |
| Rescan scan | Keyset over published products by id, texts by PK: plain `findMany` |
| Reconciliation cursor | Keyset on `(evaluated_at, id)` with a `cursor`/`gt` pair: plain `findMany` |
| `offerListings` consistency | Advisory (D 9.1, ADR-0025 d1): no answer is a decision, the copy only restricts, and `listed` is one row's column checked by a CHECK, so reading it in several statements can show a tag status from a later snapshot but never a permission. Unlike `evaluateClaims`, no "one statement per decision" rule applies |
| M1 marking | A Prisma `updateMany` with a nested `offerId: { in: … }` from A7 or A9 ids (writes stay in Prisma, Ali's condition) |

If spike 2 shows Prisma's relation-filter form of A9 planning worse than the measured join, the first
fallback is two Prisma statements (revision ids, then products by `publishedRevisionId in`), not raw
SQL.

## 7. Grants

Under platform.md 10.2: hand-written in the `migration.sql` that creates the table, in the block
`-- Grants (database-designer): docs/design/data/catalog.md section 7`, to `mondapac_app` only,
mirrored in `down.sql` (every `REVOKE` before any `DROP`), nothing from the "Never" row, the expected
map of the privilege test changed in the same PR. `GRANT USAGE ON SCHEMA "catalog"` in migration 1.
No sequence; no function gets a grant.

| Table | Privileges of `mondapac_app` | `DELETE` from | Reason |
|---|---|---|---|
| `outbox` | `SELECT, INSERT`, `UPDATE (published_at)` | Never | PM2 |
| `inbox` | `SELECT, INSERT` | Prune job | PM4 |
| `products` | `SELECT, INSERT`, `UPDATE (family_code, scope, owner_seller_id, status, discarded_at, own_brand, matched_into_product_id, promoted_at, retired_at, withdrawn_at, paused_at, paused_by_account_id, published_revision_id, pending_revision_id, pending_submitted_at, claim_text_flagged_at, photo_taken_down_at, last_changed_at, version)` | Never (Q-K2: discard is a status) | Type, code, creator immutable (CAT-10); family only with a revision pointer (trigger) |
| `product_variants` | `SELECT, INSERT`, `UPDATE (state, published_at, retired_at)` | Never (the guard refuses it for every role) | M-1 |
| `product_code_counters` | `SELECT, INSERT`, `UPDATE (next_value)` | Never | |
| `category_trees` | `SELECT, INSERT`, `UPDATE (version)` | Never | |
| `platform_categories` | `SELECT, INSERT`, `UPDATE (parent_id, status, merged_into_id, published_revision_id, version, position, show_in_menu, image_id, seo_title, seo_description, seo_noindex, slug, hidden_by_id)` | Never | Creator kind immutable; never deleted. `slug` is granted by C3a with its history writer: the use case retires the old slug in the same unit and the C2 trigger refuses a slug another category retired less than 12 months ago |
| `attribute_definitions`, `attribute_families` | `SELECT, INSERT`, `UPDATE (status, published_revision_id, version)`; definitions also `archived_by_request_id` (slice 21) | Never: "delete" means archive (Q-K6) | Code, type, localizable immutable |
| `product_working_copies` | `SELECT, INSERT, UPDATE, DELETE` | 4 (discard and prune, 10.1) | |
| `offers` | `SELECT, INSERT`, `UPDATE (product_id, seller_sku, condition_code, description, handling, attestation_recorded_at, attestation_account_id, shelf_category_id, status, off_sale_*, listed, submitted_at, first_published_at, deleted_at, version)` | Never (a discarded draft's Offer becomes `deleted`) | `seller_id` never changes (PRC 2.3) |
| `offer_tags` | `SELECT, INSERT`, `UPDATE` on every column except `id, offer_id, seller_id, type_code, created_at` | Never | |
| `tag_reevaluation_requests` | `SELECT, INSERT`, `UPDATE (state, cursor_offer_id, counts, settled_at, created_at)` (`created_at` since C4a) | Purge (10.3) | |
| `offer_owner_notices` | `SELECT, INSERT`, `UPDATE (state, outcome, attempts, next_attempt_at, settled_at)` | Purge (open) | Certification slice 15 (3.27) |
| `missing_details_emails` | `SELECT, INSERT`, `UPDATE (seller_name, product_name, missing_labels, state, outcome, attempts, requested_at, requested_by, settled_at)` | Never (the table keeps the latest request per seller and product; history is in the audit log) | "Email sellers" (3.32); the keys and the tenant never change |
| `saved_filters` | `SELECT, INSERT`, `UPDATE (visibility, name, updated_at)` | The application (a filter is a preference, not a record to keep) | Saved filters (3.28); the document, owner, list and position never change after the insert |
| `platform_import_jobs` | `SELECT, INSERT, DELETE`, `UPDATE (state, file_deleted_at, start_as, skip_errors, to_import, added_rows, failed_rows, stop_reason, not_before, lease_until, version, started_at, finished_at)` | Purge (10.3, 10.4): discarded jobs at once, finished and stopped after 90 days | Admin import (3.29); the owner, file, counts of the check and the creation time never change |
| `platform_import_rows` | `SELECT, INSERT, DELETE`, `UPDATE (run_state, run_code, product_id, product_code)` | With the job (cascade) | Admin import (3.29); the check result never changes |
| `product_images` | `SELECT, INSERT, DELETE`, `UPDATE (state, refusal_code, raw_object_key, master_object_key, master_sha256, media_type, pixel_width, pixel_height, taken_down_at, taken_down_by_account_id, takedown_reason_code, version)` | 13 (draft images of a discarded draft; master retention); the delete guard limits it to `received`, `scanning`, `clean`, `refused` | Hassan L3 |
| `claim_text_rescans` | `SELECT, INSERT, UPDATE` | Never | |
| `seller_categories`, `category_proposals` | `SELECT, INSERT, UPDATE` | Never | |
| `seller_category_names` | `SELECT, INSERT, UPDATE, DELETE` | 23 | Mutable names |
| `attribute_relaxation_requests` | `SELECT, INSERT`, `UPDATE (status, confirmed_by_account_id, closed_at, cancel_reason, version)` | Never (the guard refuses it) | One-way status (3.21) |
| `product_url_keys` | `SELECT, INSERT`, `UPDATE (state, retired_at, version)` | 22 (never-public keys, SL-data 3.5) | |
| `seller_import_jobs` | `SELECT, INSERT, DELETE`, `UPDATE (state, file_deleted_at, skip_errors, to_import, created_rows, updated_rows, unchanged_rows, failed_rows, stop_reason, not_before, lease_until, version, started_at, finished_at)` | Purge (10.3, 10.4), as `platform_import_jobs` | Seller import (3.31) |
| `seller_import_rows` | `SELECT, INSERT, DELETE`, `UPDATE (run_state, run_code, product_id, offer_id, product_code)` | With the job (cascade) | Seller import (3.31); the check result never changes |
| `seller_import_photos` | `SELECT, INSERT, DELETE` | With the job (cascade) | Seller import (3.31) |
| `ai_listing_suggestions` | `SELECT, INSERT, DELETE` | 25 | Purged with the draft |
| `rate_counters` | `SELECT, INSERT, UPDATE, DELETE` | 4 | Counters |
| `platform_category_revision_texts`, `platform_category_slug_history` | `SELECT, INSERT` | Never | Categories C2; insert-only (CA3) |
| Every table of the 5.1 insert-only list | `SELECT, INSERT` | Never | CA3 |

**`test:db` assertions** (CE-data 8, Hassan L-a): for each insert-only table, on the application
connection `UPDATE … WHERE false`, `DELETE … WHERE false` and `TRUNCATE` fail with `42501`; on the
owner connection `UPDATE` and `DELETE` **against a real row** inserted by the test fail with `23001`,
the row is unchanged afterwards, and `TRUNCATE` fails with `23001`; driven by the list in the
expected map. Also against real rows: the variant guard (`retired → published`, `published →
proposed`, any `DELETE`: `23001`; a v4 id: `23514`; a `single` variant retired while its product is
not `discarded`: `23514`), `products_discarded_check` and a `discarded` product with a revision
pointer (`23514`), a `DELETE` on `products` or `offers` as `mondapac_app` (`42501`), the not-retired revision trigger
(`23514`), the no-cycle trigger (`23514`), `offers_listed_check`, `offer_tags_badge_data_check`,
`product_revision_decisions_checks_check`, `offer_tags_pending_publish_check` (a `pending-publish` row
with badge data or with `copy_revision_published = true`: `23514`), the relaxation CHECKs of 3.21 (including `cancel_reason`) and its guard (`UPDATE`
of a `confirmed` row, of `requested_by_account_id` on an `open` row, `DELETE`: `23001`), a second
`open` request for one definition (`23505`), **a cancel of an `open` request that succeeds**
(`status = 'cancelled'`, `cancel_reason`, `closed_at`, `version + 1`; Ali B1, Hassan L1), a version
step other than one (`23001`), a back-dated `closed_at` (`23514`, L2), an expiry over 168 hours
(`23514`); the M2 triggers (clearing `material` with no request or with an `open` one, archiving a
material definition with none or with a cancelled one, removing a material definition from a family
with none: `23514`; the same three succeed with a `confirmed` request of the right kind; a request
used a second time: `23505`); `offer_tags_published_copy_check` (an `active` tag with
`copy_revision_published = false`: `23514`, M1); a tag status change or a new tag without its
history row (`23001` at commit) and a status change without `change_seq + 1` (`23514`); the image
CHECKs (`public` with a raw key, a master key under another product's prefix: `23514`), the image
delete guard on a `public` row (`23001`) and an `UPDATE` of `product_id` as `mondapac_app`
(`42501`); a 65th category level (`23514`); the shelf FK with another
seller's category (`23503`), and a child row in the other Market (PM6, `23503`). Column-level
`UPDATE` tables join the platform.md 10.4 column test.

## 8. Migration plan

### 8.1 Order (one PR with a migration open at a time)

| # | Slice | Migration | Contains |
|---|---|---|---|
| 1 | 1 | `catalog_products_core` | `CREATE SCHEMA "catalog"`; `reject_mutation()`; `outbox`, `inbox`; `products` (slice-1 columns); `product_variants` with guard trigger (including the Simple-variant rule), CA7 CHECK, single partial unique; `products.discarded_at` and `products_discarded_check`; `product_code_counters`; grants |
| 2 | 2 | `catalog_category_tree` | `category_trees`; `platform_categories` with the no-cycle trigger and function; revisions and names with triggers |
| 3 | 3 | `catalog_attributes` | The five tables of 3.5 (revisions' `relaxation_request_id` columns without their FKs; no `archived_by_request_id` yet) |
| 4 | 4 | `catalog_revisions` | `product_working_copies`; `product_revisions`, texts, categories, variants (with the not-retired trigger), decisions (check columns included); `rate_counters`; on `products`: `published_revision_id`, `pending_revision_id`, `pending_submitted_at`, their FKs and CHECKs (`NOT VALID` then `VALIDATE`), the published-revision partial unique, the seller-list and queue partial indexes; the `discarded`-without-revision CHECK (`NOT VALID` then `VALIDATE`); `product_working_copies_market_id_last_saved_at_idx` with `DELETE` granted |
| 5 | 7 | `catalog_offers` | `offers` (without `shelf_category_id`), `offer_history`; no `DELETE` on `products`, `product_variants`, `offers` (Q-K2); the Offer queue partial index (moved here from 8, see the note below the table) |
| 6 | 8 | `catalog_offer_tags` | `offer_tags` (copy, check constraints including `offer_tags_published_copy_check`, `change_seq` and its trigger, open-tag partial unique, autovacuum settings), `offer_tag_history` (with `change_seq` and its unique), then the deferred `offer_tags_history_present` constraint trigger |
| 7 | 9 | `catalog_name_search` | Trigram index of 6.2 (after the platform `pg_trgm` PR) |
| 8 | 10 | `catalog_review` | `offer_publication_decisions` |
| 9 | 11 | `catalog_fanout` | `tag_reevaluation_requests` |
| 10 | 12 | `catalog_tag_selection` | Three selection indexes and the reconciliation index of 3.15 (issuer and type-code indexes with their handlers); request `cause`, `subject_id`; F1 |
| 11 | 13 | `catalog_images` | `product_images` (raw-key and master-prefix CHECKs, raw-key partial index, delete guard, column-level `UPDATE` grant), renditions, `product_revision_images`; `products.photo_taken_down_at` |
| 12 | 18 | `catalog_claim_text_rescan` | `claim_text_rescans`; `products.claim_text_flagged_at` |
| 13 | 21 | `catalog_attribute_relaxation` | `attribute_relaxation_requests` with its CHECKs, the two FK-target uniques, the status index, the open partial unique and the guard trigger; `attribute_definitions.archived_by_request_id` with its FK, unique and CHECK; the same-definition and same-family FKs from the revisions' `relaxation_request_id` and their uniques (`NOT VALID`, then `VALIDATE`); `relaxation_confirmed()` and the three M2 triggers. `down.sql`: drop the M2 triggers and functions, the FKs, uniques and the root column, then the guard trigger, its function and the table. **Built in part (2026-11-02, attributes A2 part 3, `20261102200000_catalog_attribute_relaxation`):** the table with every CHECK, the definition FK-target unique, the status index, the open partial unique, the guard and TRUNCATE triggers, the revisions' same-definition FK and its unique, `relaxation_confirmed()` and the definition-revision M2 trigger (a draft clears `material` freely; the clearing revision's author must be the confirmer). After the A2 reviews (Mojtaba M1 and M2, Hassan M1 to M3): the guard also runs on INSERT and admits only an `open` row at version 1; `attribute_definitions_guard` refuses any status move into `draft` or out of `archived` and any move of `published_revision_id` to a lower `revision_no` or to NULL. The status index is named `attribute_relaxation_requests_market_id_status_expires_at_idx`. `archived_by_request_id`, the same-family FK-target unique and FK, and the archive and family M2 triggers come with the use cases that archive a published definition and change a family's members |
| 14 | 22 | `catalog_url_keys` | `product_url_keys` (Q-K9) |
| 15 | 23 | `catalog_seller_categories` | The tables of 3.22; `offers.shelf_category_id` and its FK (`NOT VALID`, `VALIDATE`) |
| 16 | 24 | `catalog_seller_import` | 3.31 (replaces the 3.24 outline; domain 14c) |
| 17 | 25, 26 | `catalog_ai_listing`, `catalog_ai_claim_flags` | 3.25 |

**As built in migration 5** (`20261009030000_catalog_offers`, Mojtaba 2026-10-09): (a) the Offer
queue partial index `offers_market_id_submitted_at_pending_idx` is created with the table, while it is
empty, instead of on a live table in migration 8; (b) one CHECK added to 3.13,
`offers_first_published_check` (`status <> 'published' OR first_published_at IS NOT NULL`); (c) the
fifth cause code, unnamed in D 6.4, is `description-claim-text` (column
`off_sale_description_claim_text`); (d) `offer_history` carries the 3.14 snapshot column
`shelf_category_id` (nullable, no FK) from this migration, so slice 23 alters no insert-only table;
its `changed_fields` elements match `^[a-z][A-Za-z0-9_.-]{0,63}$`; the snapshot obeys the Offer's
handling and `listed` rules (`offer_history_handling_required_check`, `offer_history_listed_check`
with `listed = (status = 'published' AND cardinality(off_sale_causes) = 0)`), `actor_account_id` is
NULL iff `actor_kind = 'system'` and `acting_admin_account_id` only with a seller actor.

**As built in migration 9** (`20261017180000_catalog_fanout`, slice 11, Hossein 2026-10-17;
awaiting Mojtaba's sign-off): (a) `tag_reevaluation_requests` per 3.18 with its CHECKs, the
partial uniques (one pending `revision-published` request per product, one per revision, one per
source event) and the claim index, created with the empty table; grants SELECT, INSERT and UPDATE of
`state`, `cursor_offer_id`, `counts`, `settled_at` only (no DELETE until the 10.3 purge); (b) the
slice 8 follow-up columns `offer_tag_history.type_revision_id` and `valid_until` (nullable: the
history is insert-only, so earlier rows keep NULL and the history-presence check does not compare
them); (c) the entry-path CHECKs of `offer_tags.last_change_cause` and
`offer_tag_history.entry_path` gain `offer-approve` (added `NOT VALID`, then `VALIDATE`). Behaviour
(design 5.1a point 3, 5.4): every tag write takes a conditional lock of the product row at the
version it asked about, so it waits for a racing publish and then asks again; `offer.approve`,
`product-revision.approve` and a submit that publishes at once re-ask every open tag in the publish
unit (a `pending-publish` tag becomes `active` only on that fresh answer); a PLATFORM publish marks
`active` tags `rechecking` in its unit (rule M1; a `suspended` tag stays `suspended`) and writes the
request the job `catalog.reevaluate-tags` settles Offer by Offer. `product-revision.approve` locks the
product row at the reviewed version before it reads the pending revision and the owner's Offer
(Hassan M-1). The job's `progress` stores counts alone at an equal cursor (Mojtaba F4).
Follow-ups (Mojtaba, PR #397 review): **F1** (contract step for slice 12) the history-presence
trigger should also compare `type_revision_id` and `valid_until` with `IS NOT DISTINCT FROM`,
tolerating legacy rows whose two columns are NULL, optionally backed by a `NOT VALID` CHECK that new
rows carry both; **F3** if lock waits on `products` appear in production, the tag-write lock can
become `SELECT ... FOR SHARE` (concurrent tag writes stop serialising on one another; a publish
still waits for them), instead of the no-op version update. `offerListings` for the
`anonymous` rule answers no tags at all until slice 12 consumes the certification revoke and expiry
events (a stored `active` tag can outlive its certificate; Hassan, certification revoke review).

**As built in migration 10** (`20261017200000_catalog_tag_selection`, slice 12, Hossein
2026-10-17; Mojtaba's review of PR #398: B1 to B3 and follow-ups 1, 5, 7, 9 applied, re-review
pending): (a) three selection indexes, each ending in `offer_id` (certificate, submission,
seller; B1), and the reconciliation index of 3.15, plain `CREATE INDEX` (no deployed environment
holds catalog rows; a deployed one would build each `CONCURRENTLY`, alone in its file); the issuer
and type-code indexes are not built (follow-up 1: they come with their handlers' slice); the plans
of the certificate selection and of the reconciliation, decision join included, are tested with
sequential scans, bitmap scans and sorts off (B3: index named, no Sort, no SubPlan; Prisma sends
the join as two `LEFT JOIN`s that the `WHERE` makes inner, driven by the `evaluated_at` index); its
`down.sql` first deletes every `certification-event` request (B2: such a row cannot exist without
`cause`; the inbox rows stay, so the events are not handled again, and the reconciliation repairs
within 24 h); (b) `tag_reevaluation_requests.cause` and
`subject_id` (nullable, written once at insert, no `UPDATE` grant) with
`tag_reevaluation_requests_cause_check`: a `certification-event` request names its cause (closed
list: `seller-certification-approved`, `-expired`, `-revoked`, `-issuer-confirmed`; the product
certification, claim-policy and issuer causes join when certification publishes those events)
and the id its selection matches (seller, certificate or submission); (c) **F1 done**: the
history-presence function also compares `type_revision_id` and `valid_until` with `IS NOT
DISTINCT FROM`, tolerating only a legacy row (a copy with a basis but both columns NULL), and
`offer_tag_history_type_revision_check` (`basis IS NULL OR type_revision_id IS NOT NULL`, `NOT
VALID`) makes every new row with a copy carry its type revision, so only pre-migration-9 rows can
match the legacy branch. Behaviour (D 5.2 point 4, 5.3, 5.5, 5.6): the handler
`catalog.reevaluate-from-certification` (subscriptions on certification's approved, expired,
revoked and issuer-confirmed seller events; Market from the envelope; `runOnce`) only writes the
request; the job `catalog.reevaluate-tags` selects the Offers from the indexes above (published
copies only, D 5.1a point 5), marks the selected `active` tags `rechecking` first for an expired or
revoked certificate, asks, and settles each Offer in its own unit under the product lock (entry
path `certification-event`, `cause_event_id` on the history row, counts on the request as the re-ask
metric of D 19.2 item 5). `unavailable` never activates: the selected `active` tags go `rechecking`
and the request stays pending; a page that fails twice logs an alert. Deviations from D, for
Mohammad's and Hassan's review: (1) `seller-certification-approved` carries a type id and catalog
stores type codes, so the approval selects every live tag of the seller (a superset; costs asks
only); (2) the reconciliation `catalog.reconcile-tags` runs every 10 minutes and re-asks, oldest
first and bounded (1,000 tags a run), every tag whose last ask is 24 h old, instead of one run at
03:00 local time (the scheduler has no wall-clock trigger; every live tag is still asked at least
daily, and an unanswered run's tags stay due); two consecutive failed runs of a Market log the
alert; (3) on an unanswered page the reconciliation also marks `active` tags `rechecking` (D 5.2
point 4), so an outage of certification longer than a run removes badges until it answers;
(4) Hassan L-1 (certification review) decided here: the `system` `offerListings` read answers the badge of an `active`
tag again, but only while its copy's `valid_until` is after the read instant (an expiry shows no
badge even before its event is handled); the `anonymous` read keeps answering no tags.
Hassan's PR #398 review: **M-1** every run of `catalog.reevaluate-tags` first marks `rechecking`
the selected `active` tags of every pending expired or revoked request (the Offers after its
cursor, one unit per Offer, bounded pages; 1,000 requests a run), before any ask and whatever the
limit of 10 requests a run, and `listPending` lists those requests first, so a badge outlives its
certificate's end by at most one run even behind failing requests; **I-2** `listPending` names
the kinds it settles in `WHERE`, before `LIMIT`; **L-1** the `rechecking` marking runs one unit per
Offer and retries a lost race once on a fresh read, so one stale Offer never rolls back the page;
**L-2** the reconciliation stops a run only when the whole batched ask fails; an Offer answered
`unavailable` alone is marked `rechecking`, logged by id, and the run goes on. The count of
consecutive failed runs behind the alert is kept **in the worker process** (a restart or a second
worker process starts it at zero), so the alert can come late, never falsely; a persisted count is
left to the platform's job metrics. **L-3** a db test proves the `system` read drops the badge of a
still `active` tag when `valid_until <= now` (equality included).
"Sell without this badge" is `own-offer.remove-suspended-tag` (`POST
/catalog/seller/offers/{offerId}/tags/{typeCode}/sell-without-badge`, body
`{confirmSellWithoutBadge: true}`, refused in acting-as; entry path `seller-remove-suspended`).
Not yet built: the product-certification, claim-policy and issuer-deactivated handlers (no
producer event yet), the C-6 mail and the tag suspended or restored mails (no mail path in catalog
yet), and the tag audit rows of D 11.3.

This matches D 15.1's list (1, 2, 3, 4, 7, 8, 10, 11, 12, 13, 18, 21, 23, 24, 25, 26) plus 9
(trigram, only with option A) and 22 (url keys). No migration: P1, 5, 6, 14, 15, 16, 17, 19, 20 —
every column those slices write exists earlier (match and promotion columns, all five off-sale
causes and the decision's check columns are created with their tables).

### 8.2 Safety on live tables

As SL-data 9.3 and CE-data 9.2: every migration starts with `SET lock_timeout = '5s'`. New nullable
columns are catalog-only changes. A CHECK or FK added to an existing table is `ADD … NOT VALID`
followed by `VALIDATE CONSTRAINT` in the same file (migrations 4, 13, 15). An index on a table that
holds rows in a deployed environment is `CREATE INDEX CONCURRENTLY`, alone in its file, hand-written
(SL-data spike S3) — this applies at least to migrations 7 and 10 (`offer_tags` and
`product_revision_texts` are the largest tables) and to every index of migration 4 on `products` if
an environment holds products by then. Adding an off-sale cause later: `ADD COLUMN … boolean` (nullable),
backfill `false` in batches by a worker job, then `SET NOT NULL` through the CHECK route of SL-data
9.3, then swap `offers_listed_check` (`DROP` and `ADD … NOT VALID`, `VALIDATE`) in one file.
Backfills never run inside a migration, with one bounded exception: while no environment is deployed
and the tables hold only seed rows, a small backfill, a `SET NOT NULL` scan and a CHECK without `NOT VALID`
may run in the file. The categories C2 migration is that case (six seed rows); it states so in its header.

### 8.3 `down.sql` and reversibility

- Reverse order: `REVOKE` first; triggers before their tables; FKs added to existing tables and the
  pointer FKs before the tables they point at (down of 4 drops `products_published_revision_id_fkey`
  and `products_pending_revision_id_fkey` and the three columns before `product_revisions`; down of 15
  drops `offers_shelf_category_id_fkey` and the column before `seller_categories`; down of 13 the
  M2 triggers, the revision FKs and `archived_by_request_id` before the request table); children before parents; trigger functions after
  every table that uses them (`reject_mutation()` in down of 1). No `IF EXISTS`. Down of 1 leaves the
  empty schema and revokes its `USAGE`.
- The insert-only triggers do not fire on `DROP TABLE`, so `pnpm db:check-reversible` works; test
  setup never truncates insert-only tables (platform.md 8 item 8).
- A down drops data: development and CI only.
- My sign-off per migration: platform.md 8, the five points of 10.2, the hand-written block equal to
  this document, and the partial-index list of 8.4.

### 8.4 Prisma specifics

- Prisma expresses tables, types, keys, plain indexes and the composite FKs, including the pointer
  FKs whose fields overlap other keys (SL-data spike S2).
- Hand-written: every CHECK; `COLLATE "C"`; the triggers and functions; the grants (the current-revision
  pointers are nullable plain FKs, so no deferred constraint is needed, Q-K10);
  the autovacuum settings; the trigram index; and the partial indexes, invisible to Prisma, listed for
  the catalog test: `products_market_id_published_revision_id_key`,
  `products_market_id_owner_seller_id_created_at_idx`, `products_market_id_pending_submitted_at_idx`,
  `product_variants_market_id_product_id_single_key`, `offers_market_id_seller_id_product_id_open_key`,
  `offers_market_id_seller_id_seller_sku_open_key`, `offers_market_id_product_id_open_idx`,
  `offers_market_id_submitted_at_pending_idx`, `offer_tags_market_id_offer_id_type_code_open_key`, the
  three selection indexes of migration 10 and `offer_tags_market_id_evaluated_at_idx`,
  `tag_reevaluation_requests_market_id_product_id_pending_key`,
  `tag_reevaluation_requests_market_id_created_at_pending_idx`,
  `product_images_market_id_created_at_raw_idx`, `attribute_relaxation_requests_open_definition_key`,
  `category_proposals_market_id_seller_id_pending_idx`,
  `category_proposals_market_id_created_at_pending_idx`, `seller_import_jobs_market_id_seller_running_key`,
  `seller_import_jobs_market_id_account_checked_key`, `seller_import_jobs_market_id_seller_started_at_idx` (3.31),
  `saved_filters_shared_name_key` (3.28), `platform_import_jobs_market_id_account_running_key`,
  `platform_import_jobs_market_id_queue_idx`, `platform_import_jobs_market_id_file_purge_idx` (3.29),
  `product_url_keys_market_id_product_id_held_key`, `outbox_market_id_event_id_unpublished_idx`,
  `product_revision_categories_market_id_revision_id_primary_key` (C2).
- Every partial-index predicate is a literal in the SQL Prisma sends as a parameter; the plans hold
  under unnamed statements (platform.md 10.9). This design relies on that section.

## 9. Personal data and erasure

| Data | Where | Form |
|---|---|---|
| Account ids (authors, reviewers, attestation, removers, requesters, confirmers, acting admin) | Revisions, decisions, histories, tags, relaxation rows | Clear uuid: pseudonymous identifiers. They resolve to a person only through `identity`; after `identity`'s erasure they resolve to nothing |
| Seller ids | Products, Offers, tags, categories, proposals, Import | Clear uuid; a seller is a business, the id is not personal by itself |
| Product, Offer, category text; reviewer reason text | Revisions, Offers, decisions | Clear business content (D 11.1, Hassan 19.2 item 11). A sole trader may write a name into public text: it is public by the seller's choice |
| Photos | Object storage | Master without metadata; raw upload deleted at intake end (M2): no location data is kept |
| Import file | Object storage | Private; deleted after the job's retention (24) |

No column is encrypted and catalog uses no `SubjectKeyService` key. **Erasure** (`identity`'s
CUS-03, later): catalog holds no field that key destruction must reach; account ids stay as opaque
ids, which is what the audit log does too. A closed or erased seller's products and Offers follow D 4.6a;
no data change now. When the seller-erasure design lands (CUS-03, D S-1), the consuming handler uses
existing columns and statuses only (Q-K11).

## 10. Retention, purge and jobs

### 10.1 Draft product delete

`own-product.delete` of a never-submitted product and the job `catalog.prune-abandoned-drafts`
(180 days without a working-copy save; D 4.1, Q-K2) run one unit per product, locks in the order
product → Offer → variants:
1. `products`: `status = 'discarded'`, `discarded_at`, `version` (expected version; the CHECK of 3.1
   refuses a product with a published or pending revision);
2. the draft Offer: `status = 'deleted'`, an `offer_history` row, `catalog.offer-deleted.v1`; each
   of its non-removed tags becomes `removed` (`removed_by_kind = 'system'`) with an
   `offer_tag_history` row, `entry_path = 'offer-delete'` (Hassan L5; normally none exist, since
   tags are first written at submit);
3. each non-retired variant: `retired` with `catalog.variant-removed.v1` (Q-K15 for a `single` one);
4. `DELETE` the working copy, the draft `product_images` rows (objects deleted after commit) and the
   AI suggestions.
Each event raises its aggregate's version by one (Q-K3). No audit row (D 4.1). No insert-only row is
changed; history rows stay. Lock order product → Offer → tags → variants.

**A purged seller** (sellers D 8.4; migration `20261225189900_catalog_purge_offer_texts`). The deleted Offer
and its history still hold what a never-approved applicant typed: the condition description and the SKU.
After the drafts of the seller are discarded, `catalog.purge-seller-drafts` writes the mark
`catalog.purged_sellers` (PK `seller_id`, `market_id`, `tenant_id`, `purged_at`, `cause_event_id`; `SELECT,
INSERT`; UPDATE, DELETE and TRUNCATE refused for every role), deletes the `offer_history` rows and
overwrites the Offers with `description = {}` and `seller_sku = 'erased'`, all in one unit.
- `purged_sellers_guard()` refuses the mark while a product of the seller is not `discarded`, or an Offer is
  not `deleted`, was ever submitted or published, or stands on a PLATFORM product.
- `offer_history_guard()` replaces `reject_mutation()` on `offer_history` for UPDATE and DELETE: only a
  DELETE for a marked seller passes, for every role. TRUNCATE stays refused.
- `offers_never_after_purge()`: a marked seller gets no new Offer. The mark takes an advisory lock per
  seller and each new Offer the same lock in shared mode, so one waits for the other and none is missed.
- The rows of the products, variants and Offers stay (Q-K2): ids, codes and times. A discarded draft never
  had a `brand_text`: it is written at a publication.

### 10.2 Master retention (D 10.5, D 17.1 item 1)

`catalog.purge-unreferenced-masters`, daily per Market: images of products whose `last_changed_at`
is older than 30 days, in state `clean` or `refused`, with no `product_revision_images` row (A18) and
not named by the working copy (read in code). One image per unit: clear the keys, delete the row
(grant; the delete guard allows `clean` and `refused` only), delete the objects after commit.

Raw uploads (Hassan M3): intake ends with the key kept; after commit the object is deleted and a
second unit clears `raw_object_key` once storage confirms (success or not-found). The sweep, every
15 minutes per Market over `product_images_market_id_created_at_raw_idx`, takes rows with a raw key
older than 1 hour: still `received` / `scanning` → delete the raw object, then mark `refused`
(`file.intake-timeout`) and clear the key; already `clean` / `refused` → retry the delete, clear the
key on confirmation, and count failures (a metric; an alert after 24 h). The intake prefix also has a
storage lifecycle rule expiring objects within 24 h, required in ADR-0029 (O7): the backstop if the
delete and the sweep both fail.

### 10.3 Other retention

| Rows | Rule |
|---|---|
| `rate_counters` | Hourly: windows older than 48 h (a preview contact mark: 48 h after its 30-day window closed) |
| `tag_reevaluation_requests` | Settled or superseded after 30 days |
| `inbox` | Platform prune job |
| Revisions, decisions, histories | Kept (ADR-0009 d7: published revisions kept; VER-06 references them) |
| Abandoned drafts | `catalog.prune-abandoned-drafts`, 180 days (10.1, 10.4) |
| Platform import files | `catalog.purge-platform-imports`: 7 days after the check (a discarded job's file at once; never while queued or running) |
| Platform import jobs and rows | Same job: a discarded or unconfirmed check as soon as its file is gone; finished and stopped jobs 90 days after creation. Units of 5 jobs, looped within 30 s (3.29) |
| Seller import files, jobs, rows and photo rows | `catalog.purge-seller-imports`, the same rules as the platform import (3.31) |

### 10.4 Jobs

| Job | Every | Lock key (PM8) | Work |
|---|---|---|---|
| `catalog.reevaluate-tags` | 30 s | `6604185390120384521` | A7, requests of 3.18 |
| `catalog.reconcile-tags` | Daily 03:00 Market zone | `2217309458861320097` | A15 |
| `catalog.rescan-claim-text` | On event, resumable | `7391146002835117703` | A14 |
| `catalog.purge-unreferenced-masters` | Daily | `4870913325561946201` | 10.2 |
| `catalog.sweep-raw-uploads` | 15 min, per hosted Market | `2649158803317752041` | 10.2: stuck intake and unconfirmed raw deletes |
| `catalog.purge-expired` | Hourly | `1158342076693420958` | 10.3 |
| `catalog.prune-abandoned-drafts` | Daily, per hosted Market | `8836021957413306627` | A22, 10.1: one product per unit, keyset by `(last_saved_at, product_id)` |
| `catalog.purge-platform-imports` | Hourly, per hosted Market | `-5101961643104699775` (`jobLockKey`) | 10.3, 3.29: files by retention, discarded checks at once, finished and stopped jobs after 90 days; units of 5 jobs within a 30 s budget |
| `catalog.run-seller-imports` | 5 s, per hosted Market | none (a claimed job with a lease, as the platform import run) | Domain 14c: one job's turn, as the seller who started it |
| `catalog.purge-seller-imports` | Hourly, per hosted Market | a new `jobLockKey` (the registered-keys test) | 10.3, 3.31 |
| `catalog.expire-relaxation-requests` | 15 min, per hosted Market | `5307714682290153049` | A21: each `open` row past `expires_at` → `expired` in its own unit (expected `version`), audit and `catalog.material-request-expired.v1` |

None equals Prisma Migrate's `72707369` or a key of identity, sellers or certification (a test
compares the registered keys).

## 11. Evidence

Measured on 2026-10-07 on PostgreSQL 16.15 in a throwaway cluster (C.UTF-8, 512 MB shared buffers),
with the core tables of this design (products, variants with the guard, revisions, texts, categories,
revision variants, platform categories with the cycle trigger, Offers with the cause CHECK, tags with
the copy CHECKs and partial indexes), seeded at the ceiling of 6 (AU 4×10⁵ Offers, 2.5×10⁵ tags,
7.8×10⁵ revisions, 1.2×10⁶ revision categories; ZZ a quarter, plus the 50 large PLATFORM products).
The cluster was deleted afterwards. Plans are custom (literal values), first run in the session.

| Read or write | Plan | Execution |
|---|---|---|
| A1 Offers by 200 ids | Index scan on `(market_id, id)` | 1.7 ms |
| A1 variants of those products | Bitmap scan on `(market_id, product_id, id)` | 1.2 ms |
| A2 Offers ⋈ products, 200 | Nested loop, PK probes | 4.6 ms |
| A2 names (195 revisions) | PK range | 4.0 ms (406 blocks read cold) |
| A2 revision variants | PK range with a filter | 1.0 ms |
| A2 tags of 200 Offers | Open-tag partial unique | 2.5 ms |
| **`offerListings` total** (five statements, cold) | — | **≈ 14 ms + planning ≈ 3 ms**: inside the 200 ms target |
| A5 seller list page | Backward scan of the seller partial index, name PK probes | 0.6 ms |
| A6 review queue page | Queue partial index, name probes | 1.1 ms |
| A7 fan-out page of 100 (1,000-Offer product) | Partial index range | 0.6 ms |
| A7 M1 marking, 592 tags of that product, one statement | Nested loop on the indexes | 77 ms |
| A8 whole tree (2,000 rows) | Sequential | 0.6 ms |
| A9 published products under a root (100 categories, 12,500 products) | Hash join, parallel scan of `products` | 109 ms |
| **A10 M1 marking for a root move: 11,242 tags** | A9 → Offers → tags | **1.7 s** (cold; 0.1 ms per tag) |
| A10 for a leaf move: 120 tags | Index nested loops throughout | 17 ms |
| A13 name search, sequential, no hit / common term | Parallel sequential scan | 310 ms / 43–50 ms |
| A13 with trigram GIN (25 MB, built in 4.5 s) | Bitmap index scan | 0.09 ms / 25 ms |
| A15 reconciliation page | Partial index | 0.7 ms |
| A11 tags of one certificate (154) | Partial index | 0.09 ms |
| A11 unsettled tags of a type, page 100 | Partial index | 0.7 ms |
| A16 variant count | Unique range | 0.06 ms |

Constraint behaviour, each observed (first run): the variant guard refused `retired → published`, `published →
proposed` and `DELETE` of a published row; the single-variant CHECK (since replaced by the guard rule,
re-measured below) refused retiring a Simple product's variant and the partial unique refused a second variant; the revision trigger refused
`UPDATE`, `DELETE` and the owner's `TRUNCATE` (`23001`); a retired variant in a new revision was
refused; a second open Offer for (seller, product) was refused; `listed = true` with a cause set was
refused; an Offer whose product is in another Market was refused (PM6); a shelf of another seller was
refused; badge data on a suspended tag was refused; a cycle in the category tree was refused.

**Re-run after the sign-off conditions** (2026-10-07, PostgreSQL 16.15, a second throwaway cluster,
deleted afterwards), with the variant guard carrying the Simple-variant rule in place of the old
single-variant CHECK (Ali's suggestion), the hardened cycle trigger, the 3.21 guard, the M2 triggers,
the image CHECKs and delete guard, and the tag history check; 10⁵ products (20% Simple), 5.8×10⁵
variants, 11,242 tags:

| Write | Execution |
|---|---|
| Publish 7 variants of one product (guard fires 7 times; first call in the session, incl. PL/pgSQL compile) | 1.1 ms (trigger 0.54 ms) |
| Retire 3 variants of one product | 0.74 ms (trigger 0.07 ms) |
| Discard unit, Simple variant retired (the guard reads the product row) | 0.38 ms (trigger 0.29 ms) |
| Bulk update of 1.16×10⁵ variants, guard on / off (not a request path; noisy) | 2.6–4.0 s / 2.3 s: ≈ 15 µs a row |
| M1 marking of 11,242 tags with their history rows, history check on / off | update 0.21–0.26 s, history insert 0.21–0.27 s; commit 0.23–0.25 s / 0.01 s |

Constraint behaviour of the re-run, each observed: a Simple variant retired while its product is
`draft` was refused, and allowed after the product was `discarded` in the same unit; any variant
`DELETE` was refused, for the owner too; a `discarded` product with a pending pointer was refused; a
65th category level and a cycle were refused; clearing `material` with no request or with an `open`
one was refused, and allowed with a `confirmed` one in the confirm unit; reusing that request was
refused (`23505`); the same admin confirming, a back-dated `closed_at`, a version step of 4 and any
change to a closed request were refused; **a cancel of an `open` request succeeded** (B1); archiving a
material definition with no request or a cancelled one was refused, and allowed with a `confirmed`
`archive` request; removing a non-material attribute from a family needed nothing, removing a
material one was refused without a request and allowed with a `confirmed` `remove-from-family`
request; a second open request and an expiry over 168 hours were refused; an `active` tag with
`copy_revision_published = false`, a tag insert or status change without its history row (at commit)
and a status change without `change_seq + 1` were refused; a master key under another product's
prefix, `public` with a raw key, a `public` image `DELETE` and an `UPDATE` of `product_id` as
`mondapac_app` were refused; `TRUNCATE` of the request table by the owner was refused.

Not measured: anything through Prisma; PostgreSQL 17; concurrent load (the M1 marking's row locks
against seller edits); the A6 merge with real queue sizes; the trigram index's insert cost under
load.

## 12. D 17.1 hand-offs: where each is applied

| Item | Applied in |
|---|---|
| Base list (tables per root, outbox, inbox, requests, rescan, counters, partial uniques, insert-only grants and triggers, selection indexes, ordered scan, text scan, versions, PM6, plain ids) | 1, 2, 3, 6.1, 7 |
| 1 Images: raw upload deleted at intake end, master, per-product rendition keys, `public → clean`, 30-day master retention; no originals kept | 3.19, 10.2 |
| 2 Variants: `variant-removed` in the save unit; retired never returns; server-minted ids | 3.2 (guard, CA7), 3.10 (trigger), Q-K3 |
| 3 Tags: copy keeps the revision id, indexed for exclusion; bounded, indexed M1 marking | 3.15 (`copy_revision_id`, `copy_revision_published`, partial predicates), A7, A10, 11, Q-K4 |
| 4 Seeds record "created by seed" only; no seed update path | `created_by_kind` in 3.4, 3.5; grants 7; seed test 3.4 |
| 5, 9 Two-person relaxation: requester, confirmer (different), definition id and version, kind and family id, status `open` → `confirmed` / `cancelled` / `expired`, expiry, index `(market, status, expires_at)` for the 15-minute job and the list | 3.21 (guard trigger, CHECKs, open partial unique, `cancel_reason` (Q-K14)), A21, 10.4 |
| 6 Read targets for `offerListings`, seller list, review queue | A2, A5, A6; 11 |
| 7 Raw SQL on the ADR-0030 list | 6.3: none needed |
| 8 Counters for `claim-text.check` per minute and 24 h | 3.26 |
| 10 One `sellerSku` per Offer; Import key SKU + option values; no variant SKU | 3.13, 3.10 `option_key` |
| 11 Bulk approve cap 50: no storage | 3.26 |
| 12 `maxVariantsPerProduct`: index or check | 5 and A16: no CHECK or trigger (Market value; product version serialises); no new index |
| 12a `pending-publish` tag status (no badge data; skipped by handlers and reconciliation); relaxation `version` for conditional confirm, cancel and expiry | 3.15 (status list, `offer_tags_pending_publish_check`, reconciliation predicate), A15; 3.21 `version` |
| D 8.3a named checks on the decision | 3.12, 3.17 (`required ⊆ confirmed` CHECK) |
| D 5.4 tax-override suspension in the override unit | 3.7 `revision_kind = 'tax-override'`, 3.12 `admin-authored`, 3.16 entry path `tax-category-override`; `unavailable` → `rechecking` is a status write of 3.15 in the same unit |
| D 9.2a panel reads | A6 (queue rows with kind), A10 (impact counts), A12 (Offers tab), `sensitive_reasons` codes in 3.7 |

## 13. Questions to Mohammad (closed)

Answered in D 19.4 and D 17.1 item 12b (2026-10-07); Q-K8 ruled by Ali at the data-design sign-off. Q-K15 confirmed by Mohammad in D 2.1 (2026-10-07).

| # | Point | Answer | Applied in |
|---|---|---|---|
| Q-K1 | Rows for queried content, `jsonb` for attribute values, descriptions, labels, working copy | **Closed.** Accepted, on two conditions: revision content stays immutable (CA3 triggers), and the 6.4 rescan reaches every checked text (A14 reads texts by PK; descriptions and labels in `jsonb` are read whole) | 2 CA6, 3.7 to 3.10, A14 |
| Q-K2 | Draft delete with events already sent; no prune period | **Closed.** No physical delete of products, Offers or variants: product `discarded`, Offer `deleted`, variants retired, with events; working copy and draft images deleted; 180-day prune job | 3.1, 3.2, 3.6, 7, 10.1, 10.4 (`catalog.prune-abandoned-drafts`), A22 |
| Q-K3 | Several events per aggregate in one unit vs one event per version | **Closed.** `version += n`, one version per event in a fixed order; outbox unique unchanged | 3.2, 3.26 |
| Q-K4 | Bound on M1 marking for a root move | **Closed.** One unit, refused with `category.impact-too-large` above `catalog.maxCategoryChangeTags` (AU 50,000; test Market 10). Market configuration, no storage | A10, 5 |
| Q-K5 | Suspended-tag re-ask from the by-type index | **Closed.** Accepted; partial index only if suspended plus rechecking pass 5% | 3.15 |
| Q-K6 | Delete or archive a definition | **Closed.** Archive only; no `DELETE` grant | 3.21 `kind`, 7 |
| Q-K7 | CAT-54 pending cap under concurrency | **Closed.** Soft cap accepted; made exact by the seller lock in C9a (12 Nov 2026) | 3.22 |
| Q-K8 | SQL in the cycle trigger vs ADR-0030 | **Closed (Ali).** Outside ADR-0030, on conditions: `SECURITY INVOKER`, no dynamic `EXECUTE`, fixed `search_path` and schema-qualified names, refusal at the depth cap. Applied to every catalog function | 3.4, 5.1 |
| Q-K9 | Slice 22 migration | **Closed.** Added to D 15.1 | 8.1 #14 |
| Q-K10 | Deferred FK or nullable pointer | **Closed.** Nullable pointer, NULL only inside the creating unit; no deferred FK | 3.4, 3.5, 8.4 |
| Q-K11 | Seller closure and erasure | **Closed.** No data change now (D 4.6a); erasure waits for CUS-03 (D S-1) | 9 |
| Q-K12 | Superseded but once-published copies | **Closed.** Selectable, via `copy_revision_published` as proposed | 3.15 |
| Q-K13 | Image completeness before slice 13 | **Closed.** The rule switches on when slice 13 merges | 8.1 #11 |
| Q-K14 | Open request after a definition change | **Closed.** The revise, archive or family-membership unit cancels it with reason `definition-changed`, audited | 3.21 (`cancel_reason`) |
| Q-K15 (closed: confirmed in D 2.1, Mohammad, 2026-10-07) | D 2.1 says a Simple product's variant is never retired; D 4.1 (Q-K2) retires every non-retired variant of a discarded draft | Proposal applied: the guard trigger allows `single` → `retired` only when the product is `discarded`, so consumers that saw `variant-added` get `variant-removed`. Alternative: leave the Simple variant `proposed` on discard and send no event. Please confirm in D 2.1 | 3.2 |

## 14. Open

| # | Point | Who |
|---|---|---|
| O1 | `pg_trgm` platform PR (approved by Ali, conditions in 6.2) | Kazem (provider support), Hassan (review); the PR author announces the shared file on the board |
| O2 | Spike 2 re-runs A2, A7, A10 through Prisma with concurrent seller edits (lock waits under M1) | Hossein, with me |
| O3 | Rendition size codes and object key format with ADR-0029 | Ali, Kazem |
| O4 | The rate-counter key (HKDF split as SL-data 4.4) | Kazem, Hassan |
| O6 | Closed: Q-K15 confirmed in D 2.1 (Mohammad, 2026-10-07) | — |
| O7 | Storage lifecycle rule expiring the intake prefix within 24 h, required by ADR-0029 (Proposed 2026-10-07, decision 3): the backstop if both the delete and the sweep of 10.2 fail (Hassan M3) | Ali (ADR-0029), Kazem |
| O8 | A sweep of saved filters owned by erased admin accounts (3.28): the table keeps an identity id only, which is not personal data alone; the sweep joins the erasure job when identity publishes the event it needs | Mojtaba, Hossein |

## 15. Follow-up changes

| File | Change | When |
|---|---|---|
| `prisma/schema/base.prisma`, `catalog.prisma`; migrations of 8.1 with `down.sql` | As specified | Per slice; Hossein; my sign-off |
| Privilege map and catalog tests of `pnpm test:db` | Section 7 lists, the insert-only list of 5.1, the trigger cases, the partial indexes of 8.4, `catalog.outbox` in the outbox test, the "no money or stock column" name test (1) | With each migration |
| `docs/design/data/platform.md` 10.5 guard 1 | `pg_trgm` in the extension map (with O1) | Platform PR before migration 7 |
| `docs/adr/0029-*` (Proposed 2026-10-07) | Storage lifecycle rule: the intake prefix expires within 24 h (Hassan M3, O7) | With ADR-0029 |
| `docs/design/domain/catalog.md` | Done: Q-K15 confirmed in D 2.1 (Mohammad); Q-K8 ruled (Ali) | Before slice 1 |
| `catalog.product_images`, `product_image_renditions`, `product_revision_images` (migration `20261014120000_catalog_product_images`; slice 13, PR #288) | Simplified media path: one row per uploaded photo plus three JPEG renditions (thumb, medium, large) whose bytes live in the `ObjectStore` port (`platform/storage`, local disk stand-in, key `<productId>/<imageId>/<size>`). Images are insert-only into revisions and only `clean` ones may join (trigger). Limits: 8 per product, 4 MiB upload (raw 5800kb body parser on that one route), 24 MP, sides 200 to 12000 px. Takedown (`20261017100000_catalog_image_takedown`): `clean` to `taken-down` only (trigger `product_images_state_guard`), column-level `UPDATE` on the state and the three takedown columns, key `catalog.product.approve` (not `.delete`, undeclared), event `catalog.image-taken-down.v1`; the clean-image trigger locks the photo `FOR SHARE`. Orphan sweep `catalog.sweep-orphan-images` (hourly, 48 h grace, skips photos a draft names). Not built: S3 adapter, scanner, sweep of files without a row (the `ObjectStore` port cannot list), `photoTakenDownAt` flag | Done in PR #288; handoff `catalog-media.md` |
| Categories C2 (migration `20261103100000_catalog_category_management_model`; plan v7) | Data model of the category editor: `position` (unique per sibling, deferrable), `hidden` status, `show_in_menu`, `image_id`, SEO columns; revision kinds and `reason`; `platform_category_revision_texts` (name, short description, keywords per locale; names copied by backfill and trigger); `platform_category_slug_history` with the 12-month trigger; `product_revision_categories.is_primary` with its partial unique index. Backfills run in the file (nothing deployed, six seed rows): 8.2 forbids that only for large tables. Market config `catalog.maxCategoryDepth` (AU 4, ZZ 3, schema range 3 to 4). Use cases and UI follow in C3 on; test `catalog-category-model.db-spec.ts` | Done in the C2 PR; Mojtaba, Hassan (grants) |
| Categories C3 (migration `20261105030000_catalog_category_edit_support`; plan v7) | The tree editor's writes: add, edit details, reorder, hide and show, change URL name, discard. Adds `platform_categories.hidden_by_id` (cascade marker, see 3.4) and grants `UPDATE (slug, hidden_by_id)`. Every write is a new insert-only revision with the full texts (texts row before the name row); `apply` takes the row lock with the version-guarded update first, so a second admin with the same version is `conflict.stale` and never meets the `(category_id, revision_no)` unique. Positions swap through a parking value (no deferred constraint). Review amendment: CHECK `array_ndims(keywords) <= 1` on `platform_category_revision_texts` (added NOT VALID, then validated), and add / change URL name take the named advisory lock `catalog.lock-category-slug` (class 1704) on each slug involved, sorted. Test `catalog-category-editor.db-spec.ts` | Done in the C3a PR; Mojtaba, Hassan (claim-text path) |
| Categories C9a (migrations `20261112170000_catalog_seller_categories`, `20261112170001_catalog_offers_shelf_key_validate`, `20261112170002_catalog_offers_shelf_index`; brief rewritten 5 Nov 2026) | The tables of 3.22: `seller_categories` (shelf; slug unique per (Market, seller), `COLLATE "C"`; status `active`, `promoted`, `merged`, `archived`, terminal once closed; unique `(market_id, id, seller_id)` for the same-seller keys), `seller_category_names` (name and description per locale) and `category_proposals` (names and descriptions as JSON objects per locale, normalised name, prepared reason codes only, decided once from `pending`). Partial unique `category_proposals_pending_name_key` on (Market, seller, parent, normalised name) where pending; partial indexes for the cap count, the admin queue and the shelf column. `offers.shelf_category_id` with the composite key `(market_id, shelf_category_id, seller_id)` to the shelf (`NOT VALID`, then `VALIDATE`), so a shelf on an Offer is always its own seller's. Guard triggers on both tables (no delete, immutable columns, version +1). Rate counter kind `category-propose.seller.day`. Deviation from 3.22 for review: the description is per locale, not one text column. Market config `catalog.maxPendingCategoryProposals` (optional, AU 5, ZZ 3, default 5). Tests `catalog-seller-categories.db-spec.ts`, `seller-category.use-cases.spec.ts`, contract `catalog-shelf-isolation.contract.spec.ts` | C9a PR; Mojtaba (migration), Hassan (keys, ownership) |
| Public photo reads (storefront images package; no migration) | Two read-only readers over the slice 13 tables, `PrismaPublishedImagesReader`: the public photos of a published product's `published_revision_id` (revision rows by `position`, joined to the photo's state in one statement, `clean` only, at most 8 per product) and one rendition key of such a photo. Every statement is scoped by `market_id` and the revision's own `product_id`. Uses the existing grants and indexes (`product_revision_images` primary key and `(market_id, revision_id, position)`); no new index needed at this size | Done; `test/db/catalog-published-images.db-spec.ts` |
| Variant types V6 (migration `20261107010000_catalog_variant_types`; variants plan section 9) | How buyers choose a variant type: `variant_type_settings` (root per attribute definition, `current_revision_id` and `version` the only updatable columns) and the insert-only `variant_type_setting_revisions` (display style `buttons`, `swatches` or `dropdown`; option order `manual`, `alphabetical` or `by-size`; swatch colours `#RRGGBB` per option code; one seller help sentence per locale; `reject_mutation` triggers; JSONB objects with a size cap). The name, options and labels stay in Attributes. Admin reads over published revisions only, through Prisma (no raw SQL): variant types with counts and feature sets, the variants of live products with five issue filters (no seller selling, missing GTIN, duplicate GTIN, no image, missing language; an absent, null or empty label is missing). "Out of stock everywhere" is not read here: stock is inventory's (ADR-0024 decision 5). Test `catalog-variant-admin.db-spec.ts` | V6 backend PR; Mojtaba, Hassan (keys) |
| Cultures (migration `20261111120000_catalog_cultures`; multi-culture package 1, ADR-0047) | Final table names of ADR-0047 decisions 1 and 4, all in `catalog`, all with `market_id` and `tenant_id`, built like the business activities. `cultures`: `code` (lower case words with hyphens, unique per Market, never updated), `status` `draft` / `active` / `inactive`, `display_order` 0 to 9999, `required_certification_type` (a certification type code as a plain string, no key across schemas; the use cases check it against the active types through certification's facade), `badge_colour` (a design-token name), `is_default`, `created_by` (null for a seeded culture), `version`. At most one default per Market (partial unique index `cultures_one_default_key`), and the CHECK `cultures_default_active_check` keeps it active. `culture_names`: `(market_id, culture_id, locale)` with `name` (1 to 80) and `description` (null or 1 to 300); a locale is published only when the description exists; English (the Market's default locale) needs both, enforced by the use case; a name is unique per Market and locale, case-insensitive. `culture_categories`: `(market_id, culture_id, category_id)` with `visible`, `certification_mark` (`required` / `neutral` / null = inherit), `updated_by`, `updated_at`; foreign key to `platform_categories` (restrict). With no row anywhere up the tree a category is visible and `required`; visibility comes from the nearest row up the chain and the mark from the nearest row that has a mark (pure function `resolveEffectiveMarks`). Grants: no `DELETE` on `cultures` (a culture is made inactive; column `UPDATE` excludes code, creator and creation time); names and mark rows may be deleted. Seed: `config/catalog-seed/<MARKET>.json` key `cultures` (AU: `muslim`, default, requires `halal`; seed text is claim-checked like any other), job `catalog.seed-cultures`. Seller and product counts and the seller link come with packages 2 and 3. Access paths: `(market_id, status, display_order)` serves the list, `(market_id, category_id)` serves the restrict check of the category foreign key, and the name search has no index at this size (at most 200 cultures per Market). A second admin making a culture the default at the same moment gets `conflict.stale` (the one-default index). Test `catalog-cultures.db-spec.ts` | Multi-culture package 1 PR; Mojtaba (sign-off), Hassan (protected key `catalog.culture.edit`) |
| Culture visibility (multi-culture package 3a, ADR-0047 decision 5, ADR-0048 M2; no catalog migration) | **Rule** (pure function `domain/culture-visibility.ts`, `cultureVisibility`): a published Offer is visible in an `active` culture when its seller is `approved` there (sellers facade `approvedCulturesOfSellers`), every platform category of its product is visible there (`resolveEffectiveMarks`: hidden when any row up the chain says hidden, so a hidden ancestor hides the whole branch, ADR-0048 security M2 of #848; no platform category = not visible), for a culture with a required type the seller holds a valid certificate of that type now (certification facade `sellerValidCertificateTypes` with the required types, answered by the canonical `sellerCertificateValidAt`, M2, for `required` and `neutral` categories alike), and, when any of the product's categories is `required` there, the Offer carries an `active` tag of the type that `evaluateClaims` allows for every variant with the stored basis (as for badges). A `neutral` category needs membership only. Any failed read is not visible; no claim is ever inferred. **Facade** `CatalogCulturesFacade`: `visibleCultureCodesForOffers(context, offerIds)` (at most 200 ids, one search sync batch, so the cultures and their rows are read once per batch, codes in display order; `culture-visibility.unavailable` on any fault) and `isOfferVisibleIn(context, offerId, codes)` (false on any fault); the tie rule of decision 9 is the pure function `lineCultureOf` (a certified culture wins, then the lower `display_order`, then the code), exported for package 7. Each method is an `anonymous` / `system` use-case pair; the culture reads `activeCultures` and `culturesByIds` got their `system` twins too (package 2's signup job called the anonymous-only read). No cross-schema join: one read-only catalog unit (the category rows of all active cultures in one statement, `culture_id IN`; the products, their published revisions' categories and variants, and the live paths batched over the call: `ClaimQueryBuilder.publishedSnapshots`, `ProductRepository.findManyByIds`, `ProductRevisionRepository.claimShapes`, `CategoryPathsReader.livePathsMany`, one statement per tree level), then the two facades. **`culture_categories.visible` nullable** (migration `20261112160000_catalog_culture_categories_visible_inherit`): NULL is inherit, written by a set with a mark and no `visible`; CHECK `culture_categories_states_something_check` (a row states a visibility or a mark); the audit's `visible` is `shown` / `hidden` / `inherit`; the down migration turns NULL into true. **Events** (for the search re-index): `catalog.culture-status-changed.v1` (aggregate `culture`, the culture's version), `catalog.culture-category-mark-changed.v1` (`cultureId`, `categoryId`; set and clear) and `catalog.culture-approvals-invalidated.v1` (N1: written in its own unit when the revert of a required-type change fails; the sellers consumer demotes and throws while approvals remain, so the outbox retries). The search index stamp now includes each culture's code, status and required type, and the count and latest `updated_at` of the Market's `culture_categories` rows, so a required-type change (locked while anyone is approved) and the first fill of `culture_codes` come from the stamp-driven reindex. **Errors.** `culture.required-type-locked` (409): a change of `required_certification_type` while any seller is approved in the culture; catalog asks sellers before the write unit, fails closed (`access.unavailable`) and re-checks after its commit; if the re-check finds an approval it reverts, and if the revert fails it logs `catalog.culture-edit.required-type-revert-failed` and queues the demotion. `culture.locale-uncheckable` (422, `details.fields`): a culture name or description in a locale the claim vocabulary does not cover; fails closed like the category and attribute editors. Tests: `culture-visibility.spec.ts` (truth table, AU/halal and ZZ/kosher), `offer-culture-visibility.use-case.spec.ts`, `culture.use-cases.spec.ts` | Multi-culture package 3a; Hassan (CERT path, certification facade), Mojtaba (search column) |
