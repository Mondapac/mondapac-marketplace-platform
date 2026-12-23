# CMS › Mega menus: the menus, the switch and the menu of a page (phase 1, API)

The mega menus of the buyer site: a bar of items under the header, each a plain link or a panel. Design:
`design/storefront/mega-menu/mega-menu-fa.html` v4 (john, 23 Dec 2026). A Market has several menus; admins
manage them on a new page CMS › Mega menus. This page is the contract the later PRs build on:

| PR  | What                                                                | State     |
| --- | ------------------------------------------------------------------- | --------- |
| 1.1 | Tables, menu document, draft, publish, versions, page picker read   | this page |
| 1.2 | On/off switch, default menu, menu per page and the precedence rule  | this page |
| 1.3 | Public read and translations                                        | later     |
| 2.1 | Admin list and editor                                               | later     |
| 2.2 | Settings page, "Shown on" tab                                       | later     |
| 3.x | The bar on desktop (3.1), the phone drawer (3.2)                    | later     |

Until 1.3 nothing here reaches a buyer.

## The document

`{ items: [0-10] }`. Rules and limits: `domain/mega-menu.ts` (`MENU_LIMITS`, also answered in `choices`).

| Part          | Shape                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Item          | `{ id, label ≤24 or null, target or null, panel or null }`                                             |
| Panel         | `{ kind: "columns", columns ≤5 }`                                                                      |
|               | `{ kind: "columns-banner", columns ≤4, banner or null }`                                               |
|               | `{ kind: "tiles", tiles ≤12 }`                                                                         |
|               | `{ kind: "list", links ≤10 }`                                                                          |
| Column        | `{ id, kind: "category", title ≤40 or null, categoryId, limit 1-10 }`: filled from live subcategories  |
|               | `{ id, kind: "links", title ≤40, links ≤10 }`: chosen by hand                                          |
| Link          | `{ id, label ≤40 or null, target }`                                                                    |
| Tile          | a link plus `image: { ref, alt ≤160 } or null`                                                         |
| Banner        | `{ id, image: { ref, alt }, title ≤40, text ≤100 or null, linkLabel ≤24, target }`                     |

An item with a panel and a target uses the target as the panel's "See all". Every key is required (null where
allowed); an unknown key is refused. `image.ref` is a picture of the slide image library (`not-found` else).

**Targets.** The admin chooses among four item types; the document stores seven target kinds. The map is
`MENU_ITEM_TYPE_OF` (answered as `choices.itemTypeOf`):

| Item type (admin) | Target kinds stored                                                       | Label                   |
| ----------------- | ------------------------------------------------------------------------- | ----------------------- |
| Page              | `site-page { key }`, `info-page { key }`, `landing-page { id }`           | null: the page's title  |
| Category          | `category { id }`                                                         | null: the category name |
| Product           | `product { id }`                                                          | null: the product name  |
| Custom link       | `path { path, newTab }`, `external { url, newTab }` (`https` only)        | required                |

The targets, their checks and the live rule are in `domain/link-targets.ts`, apart from the menu document, so
another menu of the site can use them.

Texts are plain one-line text with no `<` or `>` (`markup`); links have the footer's checks
(`domain/link-fields.ts`). Ids are short codes, unique in the **whole document**: `linkStatus` and the
translation keys of 1.3 are built from them, so the editor keeps an entry's id when it moves.

**Limits.** All upper limits hold on every save, also for a draft: at most 150 entries (`too-many-links`; an
automatic column counts with its `limit`) and 64 KiB of JSON (`size`). What a menu still lacks is allowed in a
draft, listed in `missing` and checked on publish: an item, an item with neither target nor panel, an empty
panel or column, fewer than three tiles, a banner.

## Live or not: asked on every read

The document holds ids and the admin's words only. **Whether an entry is live is asked of its owner on every
read; it is never stored in the document, and an answer that depends on it is never cached by menu or
settings version alone.** A product or category that goes away leaves the menu without a publish. The public
read (1.3) uses the same functions (`menuPageFacts`, `menuCatalogFacts`, `menuLinkStatus`) and may keep an
answer at most 60 seconds. `mega-menu-flow.spec.ts` holds this rule ("asks whether an entry is live on every
read").

| Status             | When                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `live`             | shown. A custom link is always `live`: only its form is checked                                         |
| `page-not-live`    | a coming-soon site page, an unpublished information page, a landing page outside its window or archived |
| `category-hidden`  | not in the menu by catalog's own rule (`inMenu`, below), archived, or unknown                           |
| `product-not-live` | not published, or unknown. A published product that is out of stock stays `live`                        |
| `unknown`          | catalog did not answer: hidden, never guessed                                                           |

An **empty category** is one catalog keeps out of menus: `ShowcaseCategory.inMenu` of `CatalogIndexFacade` is
true when the category's "Show in menu" switch is on, a product with a listed Offer is on it or below it, and
its parent is in the menu too. Storefront never counts products itself.

An entry that is not live does not stop a publish: buyers do not see it until it is live.

## Versions

- `storefront.mega_menus`: one row per menu: name, `version` (newest, the working copy), `published_version`
  (what buyers see), `archived_at`. `slot` is one of 30 places, unique among menus that are not archived, so
  the limit of 30 holds when two admins add a menu at once (the later one gets `storefront.conflict`).
- `storefront.mega_menu_versions`: insert-only, key `(market_id, menu_id, version)`, `kind` draft or
  published, `restored_from`, the document (CHECK: an object, ≤128 KiB as printed by PostgreSQL).
- Save, publish and restore append the next version and move the menu's row, in one unit. They carry
  `expectedVersion`; a stale one is `storefront.conflict` and leaves no row. The same document again changes
  nothing. A rename makes no version. A menu is archived, never deleted.
- **Lock order** for any unit that touches both: the Market's mega menu settings row first, then menu rows in
  id order.
- Growth: at most 500 versions per menu (`storefront.mega-menu-version-limit`; the last place is kept for a
  publish). A menu that reaches it is copied into a new one. At about 10 KiB a version, 30 full menus are
  about 150 MB, so there is no clean-up job; archived menus keep their versions.
- A stored document is checked again on read; a row that fails is never served.

## The switch, the default menu and the menu of a page

- `storefront.mega_menu_settings`: one row per Market, `enabled`, `default_menu_id`, `version`. No row means
  off, with no default, version 1. A CHECK keeps the switch off while there is no default menu. The default is
  always a published menu that is not archived.
- `storefront.mega_menu_assignments`: one row per page or group that does not follow the default, key
  `(market_id, target_kind, target_key)`, so a page never has two choices. `menu_id` null means "No mega menu".
  A page that follows the default has **no row**: giving it "default" deletes the row.
- Both tables act at once, with no draft. The settings row is their one lock and holds their one `version`:
  every change of the switch, the default or a page moves it, and a write from an older version is
  `storefront.conflict`. Archiving a menu takes the same lock, so a menu cannot be archived while it becomes
  the default or is given a page.
- Switching off keeps every menu and every choice.

**Targets** are named `<kind>:<key>`, as in the page picker (`domain/mega-menu-pages.ts`):

| Target                                             | Covers                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| `site-page:<key>`, `info-page:<key>`               | that page. `search`, `cart` and `account` (every account page) are added |
| `landing-page:<id>`, `seller:<id>`, `brand:<id>`   | that page                                                                |
| `category:<id>`                                    | the category; `includeSubcategories`: the ones below; `includeProducts`: the products of the covered categories |
| `group:all-products`, `all-sellers`, `all-brands`, `all-landing-pages`, `all-help-pages` | every page of that kind                     |

At most 50 targets a menu (and 50 with no menu), 100 changes a save. The choice is stored without asking
whether the page is live; a target that is archived or gone cannot be given a menu (`not-found`), and its row
does nothing until an admin removes it.

**Precedence** (`menuOfPage`, pure; the first that says something wins):

1. `/checkout` never has a mega menu, whatever is chosen.
2. The page's own choice.
3. For a category or product: the nearest category above that covers it. A category further up needs
   `includeSubcategories`; a product needs `includeProducts`, also from its own category.
4. The group of its kind.
5. The default menu.

"No mega menu" is a choice like any other, so it stops the search at its step.

## Routes

All under `storefront/admin`, `no-store`; writes need the CSRF token. A write answers the whole admin view.

| Route                                                  | Use case                               | Permission                     |
| ------------------------------------------------------ | -------------------------------------- | ------------------------------ |
| `GET mega-menus`                                       | `storefront.list-mega-menus`           | `storefront.mega-menu.read`    |
| `GET mega-menus/:id`                                   | `storefront.view-mega-menu`            | `storefront.mega-menu.read`    |
| `POST mega-menus` `{ name, start }` (201)              | `storefront.create-mega-menu`          | `storefront.mega-menu.edit`    |
| `PUT mega-menus/:id/draft` `{ expectedVersion, document }` | `storefront.save-mega-menu-draft`  | `storefront.mega-menu.edit`    |
| `PUT mega-menus/:id/name` `{ name }`                   | `storefront.rename-mega-menu`          | `storefront.mega-menu.edit`    |
| `GET link-pages`                                  | `storefront.list-link-pages`      | `storefront.mega-menu.edit`    |
| `POST mega-menus/:id/publish` `{ expectedVersion }`    | `storefront.publish-mega-menu`         | `storefront.mega-menu.publish` |
| `POST mega-menus/:id/restore` `{ expectedVersion, version }` | `storefront.restore-mega-menu-version` | `storefront.mega-menu.publish` |
| `POST mega-menus/:id/archive` `{ expectedVersion, settingsVersion? }` (204) | `storefront.archive-mega-menu` | `storefront.mega-menu.publish` |
| `GET mega-menu-settings`                               | `storefront.view-mega-menu-settings`   | `storefront.mega-menu.read`    |
| `PUT mega-menu-settings` `{ expectedVersion, enabled, defaultMenuId }` | `storefront.save-mega-menu-settings` | `storefront.mega-menu.publish` |
| `GET mega-menu-settings/pages` `?menuId=` or `?targets=` | `storefront.list-mega-menu-pages`    | `storefront.mega-menu.read`    |
| `PUT mega-menu-settings/pages` `{ expectedVersion, changes }` | `storefront.save-mega-menu-pages` | `storefront.mega-menu.publish` |

`start` is `{ kind: "empty" }`, `{ kind: "categories" }` (one item per main category in the menu, with
automatic columns) or `{ kind: "copy", menuId }` (that menu's working copy).

- List: `{ items: [{ id, name, status, version, publishedVersion, itemCount, isDefault, pageCount, updatedAt,
  updatedBy }], settings: { enabled, version }, limits }`.
  `status` is `draft` (never published), `published` or `changed` (published, with unpublished changes). At
  most 30 rows, so no super list.
- Menu: `{ id, name, status, version, hasDraftChanges, draft: { document, changedAt, changedBy }, published:
  { version, document, publishedAt } or null, linkStatus, missing, blockedFields, versions, choices }`.
  `linkStatus` is by entry id (an automatic column by the column's id). `versions` are the last 30 published
  ones with `changes: { added, removed, changed, reordered }` by bar item. Admins are named by
  `{ displayName }` only (null when identity cannot name them).
- `link-pages`: `?q=` (≤120) searches title and address, or `?ids=` (≤100 `ref`s, comma-separated)
  answers the named pages, an archived one too; `page`, `pageSize` (≤50, default 20). Answers `{ items:
  [{ ref, kind, key, title, path, live }], total, hasNext }`; `ref` is `site-page:offers`, `info-page:help` or
  `landing-page:<uuid>`. `use=shown-on` answers the pages a menu may be given to instead (default `link`). It needs edit, not read, because it names unpublished landing pages.
  The name is neutral because other link editors may need the same list; letting another permission (such as
  `storefront.navigation.edit`) read it is a decision for the change that needs it, with a security review.

- Settings: `{ enabled, defaultMenu: { id, name } or null, version, updatedAt, updatedBy, menus: [{ id, name,
  pageCount }], noMenuPageCount, choices: { groups, limits } }`. `menus` are the published ones.
- Pages: `?menuId=<id>` or `none` lists what a menu was given (at most 50, so no super list); `?targets=` (≤100
  refs) answers the choice of those pages, and a page that is absent follows the default. `{ version, items:
  [{ target, kind, menuId, includeSubcategories, includeProducts, status, title, path }] }`; `status` is
  `live`, `not-live`, `missing` or `unknown`. The title of a landing page that is not live is null here: its
  name needs the edit permission (`link-pages?ids=`).
- A change is `{ target, choice }`; `choice` is null (the default again) or `{ menuId or null,
  includeSubcategories?, includeProducts? }`. All changes of a save are written, or none.
- Archive: the default menu is refused (`storefront.mega-menu-is-default`). A menu with pages is
  `storefront.mega-menu-in-use` until the request carries `settingsVersion`, the version at which the admin saw
  those pages; they then follow the default again.

Refusals: `validation.failed` (400, `details.fields`), `storefront.mega-menu-not-found` and
`storefront.version-not-found` (404), `storefront.conflict`, `storefront.mega-menus-full`,
`storefront.mega-menu-version-limit`, `storefront.mega-menu-pages-full`, `storefront.mega-menu-is-default`,
`storefront.mega-menu-in-use`, `storefront.nothing-to-publish`, `storefront.mega-menu-incomplete` (409, with `details.fields`), `access.unavailable` (503).

No default role holds the three permissions; `publish` is protected. Audit: `storefront.mega-menu.created`,
`.draft-saved`, `.published`, `.restored`, `.renamed`, `.archived`, and `storefront.mega-menu-settings.changed`
and `.page-changed` (one row per page, also for the pages an archive releases), with ids, versions and counts,
never a text.

## Notes for the later PRs

- **1.3**: turn the address into a `MenuPage`, load only the rows of `menuPageTargets(page)`, and ask
  `menuOfPage`. An address that is not one of its kinds, or whose record is unknown, is `other`: the default
  menu. For landing pages of a menu use `landingPageSummaries(deps, market, ids)`, a read by id: `menuPageFacts`
  reads at most 500 pages of the Market. A changed switch, default or choice emits no event.
- **1.3**: `productsForLinking` says only whether a product is published. The public read needs name, address
  and picture of up to 150 products in one batch; add that to catalog's facade, and use it for the admin
  preview as well, so both show the same. The address of a category is `/c/<slug>` at every depth: build it in
  one function, not with the older `categoryPaths` (two levels only). Publish emits no event yet; the texts go
  to translation with 1.3, for menus published earlier too.
- **2.2**: add the settings routes to `apps/admin/src/server/bff.ts` with their query keys (`menuId`, `targets`,
  and `use` on `link-pages`). Send `settingsVersion` on archive only after the confirmation has named the pages.
  Fill the null title of an unpublished landing page from `link-pages?ids=` when the admin may edit.
- **2.1**: warn from 450 versions (`version` against `choices.limits.versions`) and offer to copy the menu; do
  not save a draft on every keystroke. Add every route to `apps/admin/src/server/bff.ts` (the guard test fails otherwise), a larger body
  limit for the draft PUT (the default is 16 KiB, a document may be 64 KiB) and a pattern for page `ref`s (ids
  there are UUIDs only today). Uploading a picture uses the slide image route and its permission
  `storefront.slide.edit`.

## Deferred (register: docs/future-enhancements)

- FE-20261223-storefront-mega-menu-scheduling: a menu with a start and an end.
- FE-20261223-storefront-mega-menu-auto-products: products with prices that fill a panel by themselves.
- FE-20261223-storefront-mega-menu-click-stats: clicks per entry.
- FE-20261223-storefront-mega-menu-audiences: a menu per delivery area or customer group.
- FE-20261223-storefront-mega-menu-choose-on-category-seller: choose the menu on those edit pages.
- FE-20261223-storefront-left-menu-from-cms: CMS › Menus › Left menu is not read by the site (existing gap).
- FE-20261223-storefront-footer-deep-category-links: found here; footer and slide links to third-level
  categories are left out.
