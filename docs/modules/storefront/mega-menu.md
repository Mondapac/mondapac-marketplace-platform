# CMS › Mega menus: the menu documents (API) and their editor

The mega menus of the buyer site: a bar of items under the header, each a plain link or a panel. Design:
`design/storefront/mega-menu/mega-menu-fa.html` v6 (john, 23 Dec 2026). A Market has several menus; admins
manage them on a new page CMS › Mega menus. This page is the contract the later PRs build on:

| PR  | What                                                               | State     |
| --- | ------------------------------------------------------------------ | --------- |
| 1.1 | Tables, menu document, draft, publish, versions, page picker read  | this page |
| 1.2 | On/off switch, default menu, menu per page and the precedence rule | later     |
| 1.3 | Public read and translations                                       | later     |
| 2.1 | Admin list, editor and preview                                     | this page |
| 2.2 | Settings page, "Shown on" tab                                      | later     |
| 3.x | The bar on desktop (3.1), the phone drawer (3.2)                   | later     |

Until 1.2 and 1.3 nothing here reaches a buyer.

## The document

`{ items: [0-10] }`. Rules and limits: `domain/mega-menu.ts` (`MENU_LIMITS`, also answered in `choices`).

| Part   | Shape                                                                                                 |
| ------ | ----------------------------------------------------------------------------------------------------- |
| Item   | `{ id, label ≤24 or null, shown, target or null, panel or null }`                                     |
| Panel  | `{ kind: "columns", columns ≤5 }`                                                                     |
|        | `{ kind: "columns-banner", columns ≤4, banner or null }`                                              |
|        | `{ kind: "tiles", tiles ≤12 }`                                                                        |
|        | `{ kind: "list", links ≤10 }`                                                                         |
| Column | `{ id, kind: "category", title ≤40 or null, categoryId, limit 1-10 }`: filled from live subcategories |
|        | `{ id, kind: "links", title ≤40, links ≤10 }`: chosen by hand                                         |
| Link   | `{ id, label ≤40 or null, target }`                                                                   |
| Tile   | a link plus `image: { ref, alt ≤160 } or null`                                                        |
| Banner | `{ id, image: { ref, alt }, title ≤40, text ≤100 or null, linkLabel ≤24, target }`                    |

An item with a panel and a target uses the target as the panel's "See all". Every key is required (null where
allowed), but for `shown`: a missing one reads as true, as in the documents stored before 2.1; an unknown key is
refused. An item with `shown: false` stays in the menu for the admin only: **the public read (1.3) leaves it out**.
Its links still count toward the limit of 150 (switching it on must never fail) and still have a `linkStatus` for
the admin; the public read need not ask whether they are live. Publish does not ask it to be complete, and needs at
least one shown item. `image.ref` is a picture of the slide image library (`not-found` else).

**Targets.** The admin chooses among four item types; the document stores seven target kinds. The map is
`MENU_ITEM_TYPE_OF` (answered as `choices.itemTypeOf`):

| Item type (admin) | Target kinds stored                                                | Label                   |
| ----------------- | ------------------------------------------------------------------ | ----------------------- |
| Page              | `site-page { key }`, `info-page { key }`, `landing-page { id }`    | null: the page's title  |
| Category          | `category { id }`                                                  | null: the category name |
| Product           | `product { id }`                                                   | null: the product name  |
| Custom link       | `path { path, newTab }`, `external { url, newTab }` (`https` only) | required                |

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
- **Lock order** for any unit that touches both: the Market's mega menu settings row (1.2) first, then menu
  rows in id order.
- Growth: at most 500 versions per menu (`storefront.mega-menu-version-limit`; the last place is kept for a
  publish). A menu that reaches it is copied into a new one. At about 10 KiB a version, 30 full menus are
  about 150 MB, so there is no clean-up job; archived menus keep their versions.
- A stored document is checked again on read; a row that fails is never served.

## Routes

All under `storefront/admin`, `no-store`; writes need the CSRF token. A write answers the whole admin view.

| Route                                                        | Use case                               | Permission                     |
| ------------------------------------------------------------ | -------------------------------------- | ------------------------------ |
| `GET mega-menus`                                             | `storefront.list-mega-menus`           | `storefront.mega-menu.read`    |
| `GET mega-menus/:id`                                         | `storefront.view-mega-menu`            | `storefront.mega-menu.read`    |
| `POST mega-menus` `{ name, start }` (201)                    | `storefront.create-mega-menu`          | `storefront.mega-menu.edit`    |
| `PUT mega-menus/:id/draft` `{ expectedVersion, document }`   | `storefront.save-mega-menu-draft`      | `storefront.mega-menu.edit`    |
| `PUT mega-menus/:id/name` `{ name }`                         | `storefront.rename-mega-menu`          | `storefront.mega-menu.edit`    |
| `GET link-pages`                                             | `storefront.list-link-pages`           | `storefront.mega-menu.edit`    |
| `POST mega-menus/:id/publish` `{ expectedVersion }`          | `storefront.publish-mega-menu`         | `storefront.mega-menu.publish` |
| `POST mega-menus/:id/restore` `{ expectedVersion, version }` | `storefront.restore-mega-menu-version` | `storefront.mega-menu.publish` |
| `POST mega-menus/:id/archive` `{ expectedVersion }` (204)    | `storefront.archive-mega-menu`         | `storefront.mega-menu.publish` |

`start` is `{ kind: "empty" }`, `{ kind: "categories" }` (one item per main category in the menu, with
automatic columns) or `{ kind: "copy", menuId }` (that menu's working copy).

- List: `{ items: [{ id, name, status, version, publishedVersion, itemCount, updatedAt, updatedBy }], limits }`.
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
  `landing-page:<uuid>`. It needs edit, not read, because it names unpublished landing pages.
  The name is neutral because other link editors may need the same list; letting another permission (such as
  `storefront.navigation.edit`) read it is a decision for the change that needs it, with a security review.

Refusals: `validation.failed` (400, `details.fields`), `storefront.mega-menu-not-found` and
`storefront.version-not-found` (404), `storefront.conflict`, `storefront.mega-menus-full`,
`storefront.mega-menu-version-limit`, `storefront.nothing-to-publish`, `storefront.mega-menu-incomplete`
(409, with `details.fields`), `access.unavailable` (503).

No default role holds the three permissions; `publish` is protected. Audit: `storefront.mega-menu.created`,
`.draft-saved`, `.published`, `.restored`, `.renamed`, `.archived`, with ids, versions and counts, never a text.

## Notes for the later PRs

- **1.2**: settings and assignments tables point at `(market_id, id)` of `mega_menus`. Archiving must also
  refuse the default menu and remove the menu's assignments, with the lock order above.
- **1.3**: `productsForLinking` says only whether a product is published. The public read needs name, address
  and picture of up to 150 products in one batch; add that to catalog's facade, and use it for the admin
  preview as well, so both show the same. The address of a category is `/c/<slug>` at every depth: build it in
  one function, not with the older `categoryPaths` (two levels only). Publish emits no event yet; the texts go
  to translation with 1.3, for menus published earlier too.
- **What buyers get of a menu** (the admin preview draws it, `menu-preview.tsx`; 1.3 and 3.x must do the same): an
  item that is off, and an entry that is not `live`, are left out; a column or a panel with nothing left in it is
  left out; an item with a live target and an empty panel is a plain link; an item with neither is left out.
- **The left menu stays** (john, 23 Dec 2026): on desktop the panel opens beside the left menu, never over it, and
  Browse products is always there. On phones a menu button in the header opens the mega menu's own drawer, titled
  "Menu", in two levels, with a Browse products link at its end; the Browse drawer does not change.
- **2.2** replaces the notice on top of the list ("Mega menus are not on the site yet") and adds the "Shown on"
  tab, the Default badge and "Make default".

## The admin editor (2.1)

`apps/admin/src/content/mega-menus`, pages `/content/mega-menus` and `/content/mega-menus/:id`.

- A new menu starts empty by default; a copy of another menu and the category tree are the other two starts.
- Nothing is saved on a keystroke: Save draft sends the whole document with the version it was loaded from. A
  menu within 50 versions of its limit shows a warning that says to copy it.
- `menu-document.ts` repeats the API's checks so a problem shows at its field; the API decides. A problem of the
  API opens the item and the column it is in.
- The pickers are shared (`apps/admin/src/shared/picker`; Showcases and Related products use them too): products,
  the buyer site's categories, and pages (`GET link-pages`). Add items takes picks of several types at once.
- A menu picture is uploaded through the slide image route and needs `storefront.slide.edit`; without it the
  editor works, only the upload is off. The panel's relay lets a library picture through for its own Market only.
- Deploy the API of 2.1 before the panel: the panel always sends `shown`, and an older API refuses it (400).
- The relay takes a 60 KiB body for the draft PUT; the API's own limit for a document is 64 KiB.
- The name of a page is read with the edit permission only: without it the editor shows its key or a short id, and
  the saved `linkStatus` says what is live
  (FE-20261223-storefront-mega-menu-view-only-page-names).

## Deferred (register: docs/future-enhancements)

- FE-20261223-storefront-mega-menu-scheduling: a menu with a start and an end.
- FE-20261223-storefront-mega-menu-auto-products: products with prices that fill a panel by themselves.
- FE-20261223-storefront-mega-menu-click-stats: clicks per entry.
- FE-20261223-storefront-mega-menu-audiences: a menu per delivery area or customer group.
- FE-20261223-storefront-mega-menu-choose-on-category-seller: choose the menu on those edit pages.
- FE-20261223-storefront-left-menu-from-cms: CMS › Menus › Left menu is not read by the site (existing gap).
- FE-20261223-storefront-footer-deep-category-links: found here; footer and slide links to third-level
  categories are left out.
- FE-20261223-storefront-mega-menu-picture-library: choose a picture already in the library; 2.1 only uploads.
- FE-20261223-storefront-mega-menu-view-only-page-names: page titles in the editor for an admin who may only view.
