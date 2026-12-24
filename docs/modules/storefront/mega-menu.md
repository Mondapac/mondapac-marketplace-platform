# CMS › Mega menus: the menus, the switch, the menu of a page (API) and the editor

The mega menus of the buyer site: a bar of items under the header, each a plain link or a panel. Design:
`design/storefront/mega-menu/mega-menu-fa.html` v6 (john, 23 Dec 2026). A Market has several menus; admins
manage them on a new page CMS › Mega menus. This page is the contract the later PRs build on:

| PR  | What                                                                | State     |
| --- | ------------------------------------------------------------------- | --------- |
| 1.1 | Tables, menu document, draft, publish, versions, page picker read   | this page |
| 1.2 | On/off switch, default menu, menu per page and the precedence rule  | this page |
| 1.3 | Public read, final link addresses, translations                     | this page |
| 2.1 | Admin list, editor and preview                                      | this page |
| 2.2 | Settings page, "Shown on" tab, the menu in the page editor          | this page |
| 3.1 | The bar and panels on desktop, the page's address for the first page | this page |
| 3.2 | The Menu button and drawer on phones and tablets                    | this page |

## The document

`{ items: [0-10] }`. Rules and limits: `domain/mega-menu.ts` (`MENU_LIMITS`, also answered in `choices`).

| Part          | Shape                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Item          | `{ id, label ≤24 or null, shown, target or null, panel or null }`                                      |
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
allowed), but for `shown`: a missing one reads as true, as in the documents stored before 2.1; an unknown key is
refused. An item with `shown: false` stays in the menu for the admin only: **the public read (1.3) leaves it out**.
Its links still count toward the limit of 150 (switching it on must never fail) and still have a `linkStatus` for
the admin; the public read need not ask whether they are live. Publish does not ask it to be complete, and needs at
least one shown item. `image.ref` is a picture of the slide image library (`not-found` else).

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
read uses the same rule (`menuLinkStatus`, facts from `application/target-facts.ts`), and an answer is never
older than 60 seconds ("The public read"). `mega-menu-flow.spec.ts` holds this rule ("asks whether an entry is live on every
read").

| Status             | When                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `live`             | shown. A custom link is always `live`: only its form is checked                                         |
| `page-not-live`    | a coming-soon site page, an unpublished information page, a landing page outside its window or archived |
| `category-hidden`  | not in the menu by catalog's own rule (`inMenu`, below), archived, or unknown                           |
| `product-not-live` | not published, paused, or unknown. A published product that is out of stock stays `live`                        |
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
  The editors of the left and Browse menus read the same list with `storefront.navigation.edit` through their own
  route, `GET site-menus/link-pages`, without `use` (site-menus.md).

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

## The public read

`GET storefront/mega-menu?path=/c/meat&language=fa` (`storefront.view-public-mega-menu`, rule `anonymous`, no
session, rate limit class `public-showcases`, `no-store`) answers what one page draws:

`{ menu: { id, version, language, items } or null, variesByPage }`

- `menu` is null for no bar: switched off, checkout, "No mega menu", or nothing live. A fault while finding the
  page's menu is `access.unavailable` (503), never a guess; the site then draws no bar.
- Item `{ id, label, link or null, panel or null }`; `link` is `{ href, newTab, external }`. Panels:
  `{ kind: "columns", columns: [{ id, title, href or null, links }], banner or null }`, `{ kind: "tiles", tiles }`,
  `{ kind: "list", links }`. Entries are flat: `{ id, label, href, newTab, external }`, a tile with `image`, a
  banner with `title`, `text` and `image`.
- `image` is `{ kind: "library", path, alt }` (the `/desktop` size; the site derives the others), `{ kind:
  "category", path, alt: "" }`, `{ kind: "product", productId, imageId }` (the site builds the address, as for
  every product photo) or null (the site's built-in art).
- An entry that is not live is left out, then a column or panel with nothing left, then an item that neither
  leads nor opens anywhere. An item whose own target is gone keeps its panel if the admin named it. A banner
  needs a live target and its picture.
- An automatic column holds the direct subcategories catalog shows in menus, in the admin's order, up to `limit`.
- No price, stock or certification is answered, no menu name and no draft.

**Which page** (`domain/site-paths.ts`): `path` is the address without its query, at most 300 characters.
`/account/*` (saved lists and orders too) is `site-page:account`, `/checkout/*` never has a bar, and `/l`, `/s`,
`/brands`, `/c` (also the old `/c/<parent>/<slug>`) and `/p` ask the owner of the record. A record that is
unknown or not open to buyers is `other`, so the answer never shows that it exists. Owners are asked only while
some page has a choice of its own. The path is never logged.

**Addresses** (`domain/site-links.ts`): `siteLinkOf(target, facts)` and `siteNameOf` are the one place that turns
a target into its address and name; they know no menu document, so the site menus (Menus PR 2.2) use them with
`targetPageFacts` and `siteCatalogFacts`. `productPath` follows the web's `productSlug`; both specs hold the same
examples. Catalog answers names, first photo and primary category in one batch (`publishedProductCards`, at most
200). The editor's status asks the same read, so a paused product is not live there either. Landing pages are read
by id, so the 500-page limit of the page list does not apply here.

**How fresh.** The switch, the default menu, a page's choice and the published version are read on every request.
A drawn menu (by Market, menu, version and language) and the category tree stay in the process for 15 seconds
(`MENU_MEMORY_MS`); an answer that catalog could not complete is not kept. The site may keep an answer at most 45
seconds more. A `language` that is not published on the site is the default one. If the newest published
version cannot be read (a damaged row, logged as an error), the newest readable of the last 10 is shown: an old
menu rather than none, so an entry removed since may show again until the next publish. While `variesByPage` is false every page but checkout has this same answer.

**Translations.** A publish or an archive records `storefront.mega-menu-texts-changed.v1` (no text);
`storefront.sync-mega-menu-texts` re-reads the menu and hands its published texts to languages as
`page.m-<menu id>.<entry id>.label`, `.title`, `.text` and `.alt`, none once archived. Buyers get Reviewed
translations only. Category and product names come from catalog in the buyer's language. A page of the site with
no label of the admin's is translated by its English name; a landing page's title stays English. A menu published
before this PR gets its texts at its next publish (no panel could publish one).

**Size.** The fullest menu allowed (150 entries, a third of them products) is 19 KB, 3.5 KB compressed (gzip);
the target is 12 KB. `mega-menu-public.spec.ts` holds the target; `MENU_SIZE=1` prints the numbers.

## The bar on the buyer site (3.1)

The bar is for any subject; the side menu, Browse products and its drawer never change with it (john,
23 Dec 2026). Code: `apps/web/src/shell/mega-menu-bar.tsx`, `use-mega-menu.ts`, `mega-menu.css`.

- **The page's address.** The root layout cannot know its page, so `proxy.ts` puts `menuPathOf(pathname)` in the
  internal request header `x-mp-menu-path`. It is always set or removed there: a value from the browser never
  arrives. `menuPathOf` (`storefront/mega-menu-path.ts`) passes only addresses of a known form, a product as its
  id and an account page as `/account`; anything else (`/invite/<token>`, the staff page preview) asks as
  `/other`, an ordinary page.
- **Reading** (`storefront/mega-menu-source.ts`). Beside the layout's other reads, for at most 1 second. An answer
  stays in the process for 45 seconds: one for all pages of a Market and language while `variesByPage` is false,
  else one per page (at most 500; made-up addresses such as `/c/x1` can push real pages out, which only means
  more reads, within the API's rate limit). So with the switch off the menu is not read: the API answers "off" once per 45
  seconds and process. Checkout asks nothing. A failure draws no bar; after a fault of the API (not after one
  buyer's rate limit) the Market is not asked again for 5 seconds.
- **Next pages.** The browser asks `/api/mega-menu?path=` only when the last answer varies by page. It keeps the
  bar on screen until the answer comes and drops the answer of a page already left.
- **The answer is checked again** (`storefront/mega-menu.ts`): links by the footer's rule, pictures only at
  addresses built on the media origin for the request's Market. Labels are drawn as text. An outside or new-tab
  link has `rel="noopener noreferrer"`.
- **Place.** The bar is inside the measured `<header>`, 44px high. `data-mega-bar` on `<html>` makes
  `--sf-header-height` start at 116px, so the side menu does not jump. A panel opens from 240px, beside the side
  menu, as high as the header and the dock leave, and scrolls inside. A short list opens under its item.
- **More.** Items that do not fit wrap to a second line that is cut off by the sheet, so the server's HTML shows
  the right ones at every width; after measuring, those are listed under More, whose place is always kept.
- **Opening.** A mouse rests 300 ms; moving down across a neighbour does not count as resting. A click opens or
  keeps open, a second click closes. Escape returns to the item. `megaOpen` lives in `shell/store-context.tsx`,
  where any overlay (Browse products, cart, search, log-in) closes it. The dim layer closes on its click, never
  on `pointerdown`: gone before the click, a touch would reach the product under it.
- **HTML and pictures.** Every panel's links are in the first HTML, hidden while closed and not prefetched; a
  panel's pictures load when it first opens.

## The phone and tablet drawer (3.2)

Under 900px the bar is not drawn; a Menu button opens the same menu in a drawer of its own (john, 23 Dec 2026).
The Browse tab, its drawer and the side menu do not change. Code: `apps/web/src/shell/mega-menu-drawer.tsx`, the
button in `header.tsx`, the rules at the end of `mega-menu.css`.

- **The button.** 44px, three lines, named "Menu", before the logo. It is in the server's HTML only when a
  published menu was read (no menu: the header is exactly as before) and the sheet hides it from 900px.
- **Room for it.** With the button there (`data-menu` on `.top-in`), the delivery pill drops its chevron; under
  340px of header row (a screen under about 372px) it keeps only the pin, whose aria-label names the whole
  address. Checked at 320, 360, 390 and 430px: nothing is cut and the page does not scroll sideways.
- **The drawer.** Browse products' frame (`.pwrap`, `.panel`), from the same side, drawn in `document.body`
  like the filters drawer, so the inert page never holds it; it is drawn in the browser only (the bar already
  has every link in the HTML). First level: every item, an item without a panel as a plain link, then a
  "Browse products" row that closes this drawer and opens Browse. Second level: Back, the item's See all,
  then the panel: a short list as rows, tiles as rows with their picture, columns that fold (the first open,
  each with its own See all when it links) and the banner last.
- **State.** `megaDrawerOpen` in `shell/store-context.tsx` counts as an overlay there and in `page-frame.tsx`:
  the page is inert and does not scroll, the desktop panel closes, and the button closes the cart, search,
  log-in, account and Deliver to. Escape, the scrim, a chosen link, another page and a window that reaches
  900px close it; the focus goes back to the button (Back on the second level focuses the item's row; after the
  hand-over, Browse products closing focuses the button). A page without a menu removes the drawer and its state.
  The promotion popup waits while the drawer is open, and gives way when it opens, as for Browse products.
- **Back button.** As for Browse products: the browser's Back leaves the page, and the drawer closes with it.

## Notes for the later PRs

- **Menus 2.2** (site menus): use `siteLinkOf` and `application/target-facts.ts`; add no second rule.
- `menuPageFacts` and the public read ask landing pages by id. The page picker (`link-pages`) still lists at most
  500 pages of a Market.
- **What buyers get of a menu** (the admin preview draws it, `menu-preview.tsx`; 1.3 and 3.x must do the same): an
  item that is off, and an entry that is not `live`, are left out; a column or a panel with nothing left in it is
  left out; an item with a live target and an empty panel is a plain link; an item with neither is left out.
- **The left menu stays** (john, 23 Dec 2026): on desktop the panel opens beside the left menu, never over it, and
  Browse products is always there. On phones a menu button in the header opens the mega menu's own drawer, titled
  "Menu", in two levels, with a Browse products link at its end; the Browse drawer does not change.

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

## The switch, Shown on and the menu of a page in the panel (2.2)

- **Settings › Storefront › Mega menu** (`/settings/storefront/mega-menu`, `settings-panel.tsx`): the switch and
  the default menu, one Save with the shared `version`. Turning on without a default is refused at the field, and
  a save that turns the switch asks first. The API's `updatedAt` also moves when a page gets another menu, so the
  page does not show it as the last change of the switch.
- **The list** says whether the mega menu is on and which menu is the default, has a "Shown on" column and "Make
  default" (published menus only; the switch stays as it is). Archive is off for the default menu. For any other
  menu the dialog reads its pages, names them and only then sends `settingsVersion`; when that read fails nothing
  is archived.
- **Shown on** (`/content/mega-menus/:id/shown-on`, a page of its own, so the menu's draft keeps its leave guard)
  is not part of the draft: Save sends every change of the tab in one request and acts at once. A category starts
  with its subcategories and without its products. A page that has another menu says so on its row and again in a
  confirmation. After `storefront.conflict` the tab reads the pages again, and what each added page has now, and
  puts the admin's own edits on top
  (`shown-on-changes.ts`).
- Add pages offers what the admin may read: pages need `storefront.mega-menu.edit`, stores
  `sellers.seller.view`, brands `catalog.brand.read`. Groups and categories need no other key. A menu that was
  never published takes no pages.
- **Page editor › Settings** has a card with the page's menu, for landing pages, information pages and the home,
  offers, express, search, sellers, cart and account pages (`page-menu.ts`). It names the group of the page when
  the page follows one (all landing pages, all help pages). Needs `storefront.mega-menu.read`; Change needs
  `publish`.
- The relay takes a 60 KiB body for the pages PUT: 100 changes are about 19 KiB.

## Brand merges (Brands upgrade PR 2.2)

A menu chosen for a brand page follows the brand when it is merged, and returns on Undo: `storefront.md`, "Brand references
follow a merge".

## Deferred (register: docs/future-enhancements)

- FE-20261223-storefront-mega-menu-scheduling: a menu with a start and an end.
- FE-20261223-storefront-mega-menu-auto-products: products with prices that fill a panel by themselves.
- FE-20261223-storefront-mega-menu-click-stats: clicks per entry.
- FE-20261223-storefront-mega-menu-audiences: a menu per delivery area or customer group.
- FE-20261223-storefront-mega-menu-choose-on-category-seller: choose the menu on those edit pages.
- FE-20261223-storefront-footer-deep-category-links: found here, done in slider PR 1.2; footer and slide links
  open `/c/<slug>` at every level.
- FE-20261223-storefront-mega-menu-landing-title-translation: a landing page's own title in the buyer's language.
- FE-20261223-storefront-mega-menu-picture-library: choose a picture already in the library; 2.1 only uploads.
- FE-20261223-storefront-mega-menu-view-only-page-names: page titles in the editor for an admin who may only view.
- FE-20261223-storefront-mega-menu-no-menu-pages: change the pages with "No mega menu" in one place; Settings
  only names them.
- FE-20261223-storefront-mega-menu-seller-name-search: find a store by any part of its name in the pickers.
