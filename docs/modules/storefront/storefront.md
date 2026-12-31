# Storefront (buyer-site content), backend v1

Speed mode (no G1/G2). Source: the content-management analysis approved by the owner on
17 Oct 2026 (option 2: ordered, admin-editable modules inside fixed, team-set sections; header,
the "Browse products" button, the mobile bottom bar and the footer are locked), plus the owner's
17 Oct 18:15Z rule that the left-rail items and the Browse drawer's categories are dynamic and
go live only after a platform admin approves them.

## Model

- **Templates, slots and modules are code** (`domain/templates.ts`, `domain/modules.ts`), never
  rows. A template lists its slots in order; a `modules` slot names the modules it allows and
  its minimum and maximum; a `fixed` slot is a section the buyer app draws itself (product
  details, a category's product list, the cart).
- **v1 templates** for new pages: `campaign-landing`, `brand-page`, `product-spotlight`,
  `info-page`. System pages have their own template each (`system.home`, ...); checkout, order
  confirmation and account are `locked`.
- **Module catalogue (closed)**: banner, category-circles, sellers-near-you, product-shelf
  (sources: bestsellers, specials, category, seller, tag, manual, linked, recently-viewed,
  for-you, bought-together; the last three are read per buyer or per product with `no-store`,
  and `bought-together` can be added only on `system.product` or a template linkable to a
  product, and such a page publishes it only once it is linked to a product; the buyer app
  draws these three shelves from package 1d-4 on), info-strip,
  text-block, image-text, faq, brand-header, product-spotlight, nav-link, nav-category, and the later showcase, slider, tiles
  and plan modules (sections below). Every
  module checks its settings; texts are plain text (no control or format characters, no HTML),
  rich text is data (heading level 2 or 3, paragraph, list), links are site paths or `https:`
  URLs, images are ready-made image keys with required alt text until catalog media exists.
- **Tables** (`storefront` schema): `pages` (system pages by key, created on first edit; dynamic
  pages by slug, served at `/l/<slug>`; archived, and deleted only while never published), `page_versions` (one
  `draft`, one `published` per page, older ones `retired`; `placements` JSON per slot), and
  `redirects` (old slugs).
- **Settings wait for publishing**: a page's title, slug, SEO fields, linked entity and live
  window, once changed, are held in its draft (`page_versions.settings`) and put on the page row
  only when a platform admin publishes it, so an editor never changes what buyers see. A new
  slug must be free at that moment; the old one then redirects (if buyers could reach it).
- **Publishing what was reviewed**: publish and approve take the draft's `versionNo` and
  `updatedAt` as the publisher saw them, and answer `storefront.draft-changed` (409) when the
  draft changed since.
- **Size**: one module's stored settings stay within 32 KB and one version's placements within
  256 KB. The public reads are in the `default` per-origin rate-limit class like every
  market-scoped route.
- **Navigation** was the system page `navigation` (slots `rail` and `drawer-categories`). Its routes and
  use cases are gone since Menus PR 3.3: the left menu and the Browse menu have their own documents
  ([site-menus.md](site-menus.md)). Its stored versions stay, read only to convert a menu that has no
  version of its own; the page routes never reach it.

## Permissions

| Key                             | Protected | Use                                                                                                               |
| ------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------- |
| `storefront.page.read`          | no        | page list, page detail, catalogue, site menus                                                                     |
| `storefront.page.edit`          | no        | page settings and draft modules, restore a version                                                                |
| `storefront.page.create`        | no        | create a landing page                                                                                             |
| `storefront.page.publish`       | yes       | publish a page's draft                                                                                            |
| `storefront.page.archive`       | yes       | archive a landing page, delete one that was never published                                                       |
| `storefront.page.stats`         | no        | block impression and click counts of a page (read in engagement, `GET /engagement/admin/block-stats`)             |
| `storefront.navigation.edit`    | no        | save a site menu's draft, restore a version (site-menus.md)                                                       |
| `storefront.navigation.approve` | yes       | publish a site menu (site-menus.md)                                                                               |
| `storefront.slide.read`         | no        | slide list, detail, copy package                                                                                  |
| `storefront.slide.edit`         | no        | create, replace draft, restore, submit for approval, archive, reorder the live slides of a position (no approval) |
| `storefront.slide.pause`        | no        | pause an approved slide (stops at once, no approval)                                                              |
| `storefront.slide.publish`      | yes       | approve a submitted draft, resume a paused slide                                                                  |

No default role holds a key (role seed unchanged, slide keys included: the role seed snapshot holds no `storefront.` key); a platform admin gives the editor keys to a
custom role. Publishing, archiving and approving stay with the Platform Administrator, who may
also edit, so one admin can publish their own draft. That is accepted while the protected keys
are theirs alone; if another role ever holds `storefront.page.publish` or
`storefront.navigation.approve`, refuse a publish by the draft's last editor (security review
L-2).

## Routes

Admin (`@RoutePopulation('admin')`, session, CSRF on writes): `GET storefront/admin/catalogue`,
`GET|POST storefront/admin/pages`, `GET|PUT storefront/admin/pages/:page` (`:page` is a page id
or a system key), `POST .../slots/:slot/modules`, `PUT|DELETE .../slots/:slot/modules/:id`,
`PUT .../slots/:slot/order`, `POST .../restore`, `POST .../publish`, `POST .../archive`,
`DELETE storefront/admin/pages/:page` (a page never published). The site
menus: `storefront/admin/site-menus` (site-menus.md); the older `storefront/admin/navigation` routes
were removed in Menus PR 3.3.

Public (`@RoutePopulation('customer')`, no session, `no-store`): `GET storefront/pages/:key`
(a never-published system page answers its template defaults), `GET storefront/landing/:slug`
(a live page, or `{ kind: 'redirect', to }` for an old slug of a live, published page or an
archived slug; an archived page never sends buyers to an archived page or to itself), `GET
storefront/menus` (site-menus.md; `GET storefront/navigation` was removed in Menus PR 3.3), and `GET
storefront/slides` (below; the only one that may be cached).

## Buyer reads (package 2, 18 Oct 2026)

The data the shelves and navigation draw lives in the module that owns it; storefront stores only
the source definition. `GET catalog/categories`: the live platform category tree (active
categories under their nearest live ancestor; id, parentId, slug, name in the Market default
locale, depth, position by name). `GET search/bestsellers` and `GET search/specials`: the
`bestsellers` and `specials` shelf sources (docs/modules/search/search.md). All anonymous,
`no-store`, default rate-limit class.

## Slide library (backend PR 1, 23 Oct 2026)

> Retired by slider PR 1.4 (23 Dec 2026): the job `storefront.move-slides-to-sliders` moved these slides into
> CMS › Sliders (`slider.md`, "The move of today's slides"). The tables and routes below stay, used by
> neither the panels nor the site, until slider PR 5.1 drops them (a rollback needs them).

A separate per-Market library of slides (kinds `announcement`, `promotion`, `link`) that slider
positions show; pages only name a position (build brief `storefront-slider`). Tables in the
`storefront` schema: `slides`, `slide_versions` (insert-only: every draft save is a new version;
only the approval stamp is ever written to a row), `slide_placements` (the projection of the live
version, with its window, so caps and the later buyer read need no join) and `slide_position_locks`
(one row per Market and position; approving locks them so two approvals cannot both pass a cap).

- **Content** (all kinds): `title` <= 60, `body` <= 160, `ctaLabel` <= 24 (needs a link), optional
  `image` `{ ref, alt, decorative }` (a placeholder/media key; alt required unless `decorative`,
  which needs an empty alt), `textPosition` start|center|end, `textTone` light|dark, one optional
  `link` `{ type: category|product|seller|page|search, id }` that makes the whole slide clickable.
  Kind `link` requires the link. Plain text only: no markup characters, no URL; a link is never a
  URL. Checked in `domain/slides.ts`, with the basic limits repeated as CHECKs.
- **Window**: `startsAt` and `endsAt` both required; `endsAt` after `startsAt` and at most 2160
  hours (90 days in absolute time, so a daylight-saving change cannot move it) later.
- **Positions** (closed list in `domain/slide-positions.ts`): `home.hero` 8 (autoplay), `home.mid`
  4, `category.top` 4, `product.below-details` 3, `cart.below-lines` 3, `landing.top` 8
  (autoplay). `autoplay` is valid only at the two autoplay positions. A placement has a scope
  (`all|category|product|seller|page`, with `scopeId`, `includeSubcategories` for a category,
  `sortOrder`); each position allows only the scopes that make sense there.
- **Draft flow**: create (a draft), replace the draft (new version, withdraws a submission),
  restore an earlier version into a new draft, view, list (filter by status and position),
  archive. A slide is only ever found in the request's Market.
- **Copy to another Market**: there is no cross-Market admin (ADR-0018), so a copy is two steps,
  each in its own Market: `GET .../slides/:slide/copy` (read key, source Market) returns a body,
  and an editor of the other Market posts it to `POST .../slides` (edit key there). Scopes are
  reset to `all`; link targets must be checked in the target Market.
- **Approval flow**: an editor submits the draft (`storefront.slide.edit`); only
  `storefront.slide.publish` approves it, naming the draft's `versionNo` it reviewed. Approving
  stamps `approved_by`/`approved_at` on the version, sets `live_version_id`, takes the draft's
  window and flags onto the slide and rebuilds the placement projection, in one unit, after
  locking the position rows. It is refused (`storefront.slide-position-full`) when a position
  would hold more than its maximum at some instant of an overlapping window; scopes count only
  when they can show on the same page (conservative without the category tree). Replacing the
  draft again withdraws a submission; the live version keeps serving until the next approval.
  Pausing (`storefront.slide.pause`) removes the projection at once; resuming needs the publish
  key and checks the maximums again. States: draft, pending approval, scheduled, live, ended
  (from the Clock and the window), paused, archived. Every change is audited
  (`storefront.slide.create|draft-change|submit|publish|pause|resume|archive|reorder`). As with pages, the
  Platform Administrator may also edit, so one admin can approve their own draft (flagged
  `selfApproved` in the audit entry); revisit if another role ever holds the publish key.
- **Reordering the live slides** (john, 24 Oct 2026; `storefront.slide.edit`, no approval): `PUT
storefront/admin/slides/order` with `{ position, scope?, scopeId?, slideIds[] }` saves the order of
  the slides that are approved at one position and scope (within the request's Market; for a scoped
  position, the same scope and scope id), and it takes effect at once. The list must be the whole set:
  every approved slide whose window has not ended at that position and scope (scheduled ones,
  approved with a start in the future, are part of the list on purpose: they take their place in the
  order before they go live), each once, first shown first. A list longer than 50 (`slideIds: count`; a position shows at most 8 at once and a window is at
  most 90 days, so 50 is about six windows of scheduled slides queued at one list), a duplicate, a malformed id, an id that is not a slide of
  this Market (`storefront.slide-not-found` is not leaked: it reads `validation.failed`
  `slideIds[i]: not-found`), a list that leaves a live slide out and a slide that is not live there
  (paused, draft, archived, ended, another position or scope) are refused: the first group with 400
  `validation.failed`, the last two with 409 `storefront.slide-order-mismatch` (`slideIds[i]:
not-live-here`, or `slideIds: incomplete`), which also covers a list that went stale because an
  approval or resume changed the set. Only the order changes (sort orders 0..n-1 in list order);
  content, window, scope, autoplay, flags and every other field of a placement still need the publish
  key through submit and approve. Pinned slides are still shown before unpinned ones; the order
  applies inside each group.
  - _Where the order lives._ The version's `placements[].sortOrder` is write-once after approval, so
    it is only the starting order of a placement. The live order is the `sort_order` of the
    `slide_placements` rows (which the public read sorts by) and is also saved per slide, position
    and scope in `slide_saved_orders`, because the projection is deleted when a slide is paused and
    rebuilt when one is approved or resumed. Every projection (approve, resume) takes the saved order
    of a placement when there is one and the version's `sortOrder` only when there is none, so a
    re-approval of one slide (even a new version that still says sort order 0) does not move it.
    Exception, so an approval is never silently overridden: when the newly approved version asks for
    a different sort order for a placement than the version it replaces, the approved version wins
    and that placement's saved order is dropped (also when the slide is paused, so a resume does not
    bring the old one back); an unchanged value keeps the saved order. Archiving a slide drops all
    its saved orders. The public read picks the placement of a slide to serve by scope specificity
    (a named entity, then a category with subcategories, then `all`; then the smaller placement id),
    never by sort order, so a reorder can never change which placement, and so which `autoplay`
    value, a page gets. A saved order whose placement a new version no longer has (other position, scope or scope id) is
    forgotten by that projection, and the placement starts from the version's sort order. Residual
    case: a slide paused while the others are reordered comes back with its old number, which may
    equal another slide's; ties are broken by start time then id, deterministically, and the next
    reorder makes the numbers unique again.
  - _Locks._ One unit of work: the named slide rows in id order (`lockSlide`), then the position row
    (`lockPositions`), then the set of live placements is read (so an approval that committed before
    the lock is seen, and one after it waits). Approve, pause and resume lock one slide and then
    their positions, so no cycle is possible between a reorder and any of them, or between reorders.
  - _Audit_: `storefront.slide.reorder` (target type `storefront.slide-order`, target id the position
    key) with `before` and `after` `{ scope, scopeId, order[] }`.
  - _What buyers see and when_: there is no in-process cache of slides; the public read queries the
    projection. The order is therefore in the next uncached answer, and the read's `Cache-Control:
public, max-age` is at most 60 seconds (and never past the next start or end), so the new order
    reaches every buyer within 60 seconds at the latest (CDN or browser caches that honour it).
  - _Follow-up (not in this PR)_: the admin app needs the current order to show. Today the list gives
    status and positions but not the sort order; a read of the live order of a position is the next
    small step.
- **Targets are checked at approval**: under the slide lock and before the stamp, `content.link` and
  every non-`all` `scopeId` are resolved in the request's Market through public facades only
  (catalog categories and published products, sellers who may sell, storefront pages that are not
  archived; a prepared search is checked by its code format). Anything missing, of another Market, or
  that could not be verified (fail closed) refuses with `storefront.slide-link-invalid` (409,
  `details.fields` lists the paths). A copy to another Market drops `content.link` and `ctaLabel`;
  the other Market's editor picks the link again. The publish audit entry carries `selfApproved`,
  true when the approver also saved the approved version.
- **Physical model and retention**: see `docs/design/data/storefront.md` (access paths, which CHECK
  guards which invariant). A slide keeps at most 100 versions; after 100 saves the editor copies the
  slide into a new one. Raising the cap needs a migration.
- **Routes** (admin, session, CSRF, `Origin` + `Sec-Fetch-Site` as every admin route):
  `GET|POST storefront/admin/slides`, `GET|PUT storefront/admin/slides/:slide`,
  `GET .../:slide/copy`, `POST .../:slide/restore`, `POST .../:slide/archive`,
  `POST .../:slide/submit|approve|pause|resume`, `PUT storefront/admin/slides/order` (declared before
  `PUT .../:slide`, so `order` is never read as a slide id).

## Public slides read (backend PR 2, 24 Oct 2026)

`GET storefront/slides?position=<key>` plus the scope the position allows (`category`, `product`,
`seller`, `page`; any other or disallowed param is a 400 `validation.failed`). Anonymous
(`@RoutePopulation('customer')`, use case `storefront.view-published-slides`), of the request's
Market only. It answers `{ position, autoplay, slides[], nextChangeAt }` where a slide is `{ id,
kind, title, body, ctaLabel, image { key, alt, decorative } | null, textPosition, textTone, href |
null, sponsored }`. Plain text only; `image.key` is a ready-made placeholder key; `href` is a site
path (`/c/..`, `/p/<id>`, `/s/<slug>`, `/l/<slug>`, or a prepared search `/offers`, `/express`,
`/certified`), never an external URL.

- Served: placement in the projection (approved, not paused or archived), window holds now, scope
  covers the page (a category slide also covers subcategories when it says so), content passes the
  checks again, sorted by the position's order and capped at its `maxActive`.
- Dropped: a slide whose link target is dead, from another Market, or whose seller is suspended
  (or has no published store address). Liveness is decided by the same `SlideTargets` port as
  approval, called with the request's context; site paths come from `LinkTargets` (category tree,
  `sellers.publishedStoreSlugs`, a new anonymous facade method).
- `autoplay` is true only when the position allows it (`home.hero`) and every shown slide asks.
- Cache: `Cache-Control: public, max-age=N`, N at most 60 and never past `nextChangeAt`;
  `Vary: X-Market-Id`. When an owner could not answer, the dependent slides are dropped and the
  answer is `no-store`. A 400 is `no-store`.

Web migration of the home banner (no data migration, no backend page change): the home hero is
always the first section. Live slides win; if there are none, the first `banner` module of the
published layout is shown as a one-slide slider (title cut to 60, an external link and its button
dropped, image only a known placeholder key); later banners stay promos.

Without JavaScript the slider still scrolls (CSS scroll-snap) and every slide is readable and
clickable, but the controls row below it (pause, arrows, picker) is an empty strip of fixed height:
it keeps its space so the page does not shift when the script adds the buttons. A slide's button
label is drawn only when the slide has a link (a label without a link is not shown). A failed slides read
shows no hero; sample slides appear only with `API_BASE_URL` empty (the local design preview).

## Facade: served placements (personalization 1d-3 B)

`STOREFRONT_FACADE.servedPlacements(context, pageId)` (`storefront.view-served-placements`, rule
`anonymous`, read only, no HTTP route): the set of placement ids buyers are served now on the page
in the call's Market, that is the enabled placements of its published version while the page is
live (not archived, inside its window). Empty for an unknown page, another Market's page, a page
with no published version, and an archived or not-yet-live page, so a caller cannot tell them
apart. `engagement` uses it to count a block's impressions and clicks only for placements that are
really served. storefront does not depend on `engagement`.

## Delivery area on the buyer site (23 Dec 2026)

The buyer site holds no delivery area of its own. With `API_BASE_URL` set:

- **Names** are those of the areas open for delivery, from `GET shipping/delivery-area-map` (public configuration, kept 8 s per
  web process; only a successful answer is kept), in the buyer's language with English as the fallback, joined in one phrase
  ("Greater Brisbane and Gold Coast"). They stand in the header, the footer, the deliver dialog, the address book, the checkout
  and the `/sell` lead. When the read fails or names nothing, the text names no place; it never shows the sample's.
- **A postcode** is asked with `GET shipping/delivery-area?postcode=`, which answers `{ delivers, region, area }`. `area` is the code of the
  area that delivers there (null when none does); only the popups use it. `region` is the state
  code from the Market's `shipping.postcodeRegions`, inside or outside the area, and null for a postcode in none of its ranges.
  When the areas cannot be read the API answers 503 `shipping.unavailable`, not `delivers: false`.
- **A check that failed is not a "no"**: the address book, the checkout and the deliver dialog say "We could not check". Checkout
  and the deliver dialog do not go on without an answer; the address book still saves the address.
- **The state** of a new address is the one of its postcode and is read-only. When the check gives none (it failed, the postcode
  is in no range, or the API is older than this field), the buyer types it, and the API's refusal of `region` is shown beside it.
  Outside the area an address can still be saved, in any state; a saved address shows its own state.
- The order-time checks did not change: ordering still refuses with `ordering.outside-delivery-area`, and `deliversTo` still
  answers false when the areas cannot be read (fail closed).
- **A public store's city** is the API's `serviceAreaName`; the code's own text is used only when the API does not send one.

`SAMPLE_DATA` stays true (search engines stay out) because these reads still answer sample values with the API on: the shell's
sellers, the home page and slides fallbacks, `loadCartSource`, the customer of `loadCheckout`, the start place of the deliver
dialog's map (`FE-20261126-deliver-map-start-place`), and the `/sell` values except its area (`FE-097`).

Deferred: `FE-20261223-storefront-open-area-without-outline` (an open area without an outline is not in the map answer, so its
name is not shown; its postcodes work) and `FE-20261223-storefront-postcode-input-from-market` (the postcode keyboard and the
length at which the check starts are fixed in the site).

## Buyer site languages (web i18n base, W2, 25 Oct 2026)

The buyer site launches in English only. Another language (Arabic, Persian first, both right to
left) is published per Market by an admin (W3) and chosen only in the signed-in buyer's profile
(W5): no URL prefix, no public switcher, no Accept-Language; guests and crawlers always get English.

- `apps/web/src/i18n/locale.ts`: `resolveLocale(profileLocale, published)` returns the profile
  language only when it is published, else `en`. Two seams: `publishedLocales()` (a constant
  `['en']`; W3 replaces it with the Market's list) and `profileLocale()` in `src/i18n/request.ts`
  (returns null; W5 reads the customer profile `locale`, which `GET identity/customer/session`
  does not return yet). A catalogue is added by listing `messages/<locale>.json` in
  `src/i18n/messages.ts`; missing keys read in English.
- Latin digits and the Gregorian calendar in every language: the request locale carries
  `-u-ca-gregory-nu-latn` (`intlLocale`), and `formatMoney`, `formatClock` and `formatDate` apply
  it. New Intl code must go through them.
- Dates and clock times are written the way of the Market's country ("25 Dec 2026", "2:30 pm" in
  Australia), while the language stays the page's: the request locale also carries the region of the
  Market of the host (`-rg-auzzzz`, `requestLocale`), and `dateLocale` reads it. Hand `dateLocale(locale)`,
  never `intlLocale`, to `Intl.DateTimeFormat`, and do not use next-intl's `format.dateTime`. Money keeps
  the language's own form ("A$8").
- Checkout before every delivery is chosen shows the server's price of the goods alone, as the cart does
  (`POST orders/summary` without an address), plus the deliveries chosen so far (`withGoodsSummary`).
- `<html lang dir>` come from the locale (`directionOf`); the stylesheet uses logical properties
  and mirrors the rest under `:dir(rtl)`. Persian loads Vazirmatn and Arabic Noto Sans Arabic,
  after the Latin brand fonts, only on their own pages (`src/i18n/fonts.ts`).
- Right-to-left rules (language module phase 2, Dec 2026; `test/rtl-storefront.spec.tsx`):
  - Prices, order numbers, phone numbers, postcodes, emails and discount codes stay left to
    right: `ltr(text, locale)` (`src/i18n/bidi.ts`) wraps them in Unicode isolates on an RTL page
    (English output is unchanged), so they also work inside a translated sentence or an
    aria-label. `formatMoney` applies it to every amount.
  - Content in an unknown language (product, seller, brand and banner text) is isolated:
    names, titles and one-line banner text in `<bdi>` (the line keeps the page's alignment),
    paragraphs (product description, seller About, brand summary) with `dir="auto"`.
  - Mirrored icons: `chevl`, `chevr`, `out` (sign out) and `send` (`FLIPPED` in
    `src/icons/icon.tsx`); other icons keep their drawing.
  - Phone, email and postcode fields type left to right; the Stripe card fields are LTR (an RTL
    page mounts the Payment Element with `locale: 'en'`, as Stripe lays out its fields in the
    direction of its language).
  - Physical `left`/`right` only for a screen edge: the safe-area gutters (`--gl`, `--gr`) and the
    centred dialog; a test refuses any other.
- A page in a non-default language must never be cached shared: once `publishedLocales()` lists
  more than English, the proxy sets `Cache-Control: private, no-store` on every document.

## Category picture and language on the buyer site (panel-site links PR 5, 24 Dec 2026)

- **Picture.** The picture an admin set on a category shows in the home page's category strip, in the head of the category page
  (beside the title), in category showcases and in the mega menu's category tiles. The site takes only the exact path of the API's
  picture route and loads it from `STOREFRONT_IMAGE_ORIGIN` (`src/storefront/category-picture.ts`), in the 240 px size. No picture,
  no image origin or an API without the field: the illustration stays, and the category page's head is as before.
- **Language.** Every read of the category tree whose names a buyer sees asks for the buyer's language
  (`catalog/categories?locale=fa`, `categoriesPath` in `src/storefront/language-query.ts`); the path is the key of the page-read
  cache, so languages stay apart. A name without a translation is the English one. The sitemap and the reads that use only ids and
  slugs (popups, card illustrations) ask for no language.
- **The request's locale is not a language code.** `getLocale()` answers a tag with Intl extensions (`fa-u-ca-gregory-nu-latn`).
  The home and landing pages, the shell, the information pages and the showcases compared it with a bare code, so they asked for no
  language and their Reviewed translations did not reach buyers. All of them now take the code through `languageCodeOf`.
- Deferred: `FE-20261224-category-picture-webp-avif` (category pictures are JPEG only).

## Slide images (file storage pilot F9, 6 Nov 2026)

An editor (`storefront.slide.edit`) uploads a picture for a slide: `POST storefront/admin/slide-images`
with `{ desktop, mobile? }`, each a base64 picture of at most 4 MB (large-body route like the category
images; admin session and CSRF). The shared image pipeline (`platform/images`) checks the type by
content, bounds the decode, applies orientation and drops all metadata. Desktop pictures (at least
960x360) are written as `desktop` (1920x720) and `desktop-small` (960x360); an optional mobile picture
(at least 400x500) as `mobile` (800x1000) and `mobile-small` (400x500), all `cover`. The answer is the
new image id. Since popup upgrade PR 3.7 it also takes one popup or one tall picture alone (see there). A slide names it in `content.image.ref` (a UUID; a ready-made key is never a UUID). Create
and draft change refuse a UUID that is not an image of this Market (`content.image.ref: not-found`).
The public slider read gives such an image `desktopUrl`, `desktopSmallUrl` and, when a mobile picture
exists, `mobileUrl` and `mobileSmallUrl`: site paths built by code, with the Market in the path (an `<img>` cannot send `x-market-id`).
`GET storefront/slide-images/:market/:imageId/:size` (anonymous, Market from the path, `public-media` rate class, `Cross-Origin-Resource-Policy: cross-origin`, the server's JPEG, hash checked, `public, max-age=300`) serves them.

Choices to confirm: the mobile picture is optional and tall (4:5); images are readable by their
unguessable id even while a slide is a draft; library images are not deleted yet and a sweep of
unreferenced slide image files is not written.

## Not in v1 (follow-ups)

Read routes for product detail, seller page and list, and the `category`, `seller`, `tag` and
`manual` shelf sources; brands (no brand in catalog yet, so no brand
source or link), uploaded images for modules other than slides, CDN caching of published layouts,
preview links, per-city layouts, scheduled publishing of a future draft.

## Promotional popups (PR 1: data and API, 3 Dec 2026)

Design: `design/storefront/promo-popup/promo-popup-design-fa.html` (v2, all four decisions made).
A popup copies the slide lifecycle: draft, submit, approve by a second person, pause at once;
versions are insert-only and the live version is stamped once (database trigger). Tables
`popups` and `popup_versions` (migration `20261204010000_storefront_popups`), grants are
column-level and nothing is deleted.

- Admin routes under `storefront/admin/popups`: list, create, view, update draft, submit, approve,
  pause, resume, archive. Permissions `STOREFRONT_POPUP_READ`, `_EDIT`, `_PAUSE`, `_APPROVE`
  (the last is protected). Approver is never the draft's author or the submitter.
- Buyer read `GET /storefront/popup?page&id&device&area`: at most one popup per answer (priority,
  then later start, then id); cached up to 60 s and never past the next change; `no-store`
  when the category tree is unavailable. Formats: `modal`, `top-bar`.
- Content is plain text (headline 60, body 160, button 24); the button goes to a site path from a
  fixed allow-list only. Scope (category, product, seller, landing page) is checked live at approval.
- PR 1 ships the `everyone` audience only. Not here: offer link and eligibility (first order,
  returning customer), the generated terms line and auto-hide of an ended offer (PR 1b, needs a
  read facade on promotions and orders); the storefront render and frequency memory (PR 3);
  admin screens (PR 2); analytics (PR 4); e-mail capture form (phase 2).

### Popups admin (PR 2, 4 Dec 2026)

Admin panel group Content, page **Popups** (`/content/popups`, new, edit). The list is a super
list: views per status with counts, search, kind and end-date filters, sort, column picker,
saved filters (list key `admin.storefront.popups`, personal and shared with `STOREFRONT_POPUP_EDIT`),
row selection with bulk Pause and Archive, CSV and XLSX export and the Market's list paging.
The list route now takes the list query contract (`view`, `q`, `kind`, `endsFrom`, `endsTo`,
`sort`, `direction`, `page`, `pageSize`, `paging`) and answers `{items,total,page,pageSize,paging,hasNext}`;
`GET .../popups/counts` and `GET .../popups/export` are new fixed paths. Filtering and sorting run in
memory over the Market's popups (a few dozen rows; no migration). The editor has Content, Where
and to whom, and When and how often sections with a live preview, the versions list, Send for
approval, Review (second person) and Pause, Resume and Archive. No new permission.

Review of PR 1614 (3 Dec 2026): the public read keeps a 10-second in-process cache per query and
answers no popup, uncached, when a read fails. A dedicated rate-limit class for this route needs
a platform migration and is registered as a future enhancement; the route uses the default class.

### Popup offer link (PR 1b, 4 Dec 2026)

A popup may advertise one offer: the Market's first-order discount, one platform promotion or, since
popup upgrade PR 2.2, a product on special (`content.offer`: `{kind: 'first-order'}`,
`{kind: 'promotion', id}` or `{kind: 'product-special', productId}`).

- `promotions` owns the facts: facade method `describeOffer` (use case `promotions.describe-offer`,
  anonymous) returns the public facts only (reward, cap, minimum spend, end, audience, `live`);
  never a budget, code, funding split or seller. A seller's own promotion, a type that is not a
  plain discount, a test-mode promotion and platform money before the tax ruling are not live.
- Storefront cannot import promotions (module cycle through engagement). It owns the port
  `POPUP_OFFERS` (exported by `StorefrontModule`); `PromotionsModule` imports `StorefrontModule`
  and registers itself as the source. With no source registered an offer popup is hidden.
- Keep the offer on save (popup upgrade PR 1.1, 23 Dec 2026): a draft change (`PUT`) replaces the
  whole draft, so `content.offer` is required there (`validation.failed`, `content.offer:required`
  when the key is absent); `null` means "no offer". Create may leave it out. The admin editor reads
  the offer from the draft and sends it back on every save, so a save no longer unlinks it.
- Approval checks the offer once: missing, over (its end, its budget, a rejection) or unreadable
  refuses with `storefront.popup-target-invalid` on `content.offer` (`not-found`, `ended`,
  `unverifiable`). An offer that is held or has not started is accepted: the popup waits for it.
  A product on special must also be live in the catalogue, like a product page target.
- The public read shows an offer popup only while the offer is live; an unreadable offer hides the
  popup and keeps the answer out of every cache. The answer carries `offerText` ("$10 off") and
  `terms` ("First order only · Min. spend $35 · Ends 31 Dec 2026."), written by the server from
  the offer in the Market's locale and time zone, never edited by an admin. A popup can lag a change of its offer by up to about 40 seconds (30 s browser cache + 10 s in-process); the approval check and the hide-on-end rule are the real controls.
- Not here: showing a first-order or returning-customer offer only to eligible visitors (needs the
  customer's orders and a non-public answer); registered as a future enhancement.

### Offer picker (popup upgrade PR 2.2, 23 Dec 2026)

- `GET storefront/admin/popups/offers?q=&offer=<key>` (use case `storefront.list-popup-offers`, popup
  **edit** key; no promotions key needed) answers `{promotions: 'on'|'off'|'unavailable', firstOrder,
platform[], more, chosen}`. Keys: `first-order`, `promotion:<id>`, `product-special:<id>`.
  `platform` holds the newest 100 matching platform promotions that need no code and are not over.
- Each offer is a `PopupOfferView`: state (`live`, `scheduled`, `held`, `waiting`, `ended`,
  `unknown`), the reason it is held (`paused`, `pending-approval`, `promotions-off`,
  `first-order-off`, `tax-ruling`, `budget-too-small`, `budget-used-up`, `test-mode`, `outside-hours`), and `offerText` and `terms` as the buyer site
  writes them. A popup's detail and every command answer carry the same for its draft and live
  version in `offers`, so an admin with only the read key sees the linked offer too.
- One source: the shared site offers of the sliders (`SITE_OFFERS`, `describeMany`). It gained `list`
  and the option `includeTest`: without it a test promotion is `missing`, as for the sliders. All
  reads run outside the storefront unit of work, because promotions and search open their own.
- A live version whose offer is gone gets `attention: ['offer-missing']` (list badge "Offer no longer
  exists", counted in Needs attention; banner in the editor). A silent owner never sets it.
- Editor section **Offer**: None, First-order discount, Platform offer (searched by name), Product
  special. The amount and terms are read-only; under them stands why buyers would not see the popup.
  When the offers cannot be read the attached one is kept. With promotions off, None and a product
  special stay available, because a special price does not depend on the promotions switch.
- Rollback: code from before this PR cannot read a stored `product-special` offer and does not serve
  that popup. Pause or change such popups before rolling back.
- Future: the button of a product-special popup is set by hand
  (`FE-20261223-popup-special-button-path`).

### New list and calendar (popup upgrade PR 3.6, 23 Dec 2026)

Design: popup-upgrade v3, section 4. No migration and no new permission key.

- A row of the list also carries `where` (each page with the name of its target, a category after its
  ancestors, and `state` `ok`, `gone` or `unknown`), `devices`, `offer` (`PopupOfferView`) and `views`
  (`{shown, used}` of the last 7 UTC days, today included). They describe the live version, or the
  draft of a popup never approved. `application/popup-list-rows.ts` reads our rows in one unit, then
  asks every other owner once for all rows, outside the unit.
- **Unknown is never "gone", "ended" or 0.** An owner that does not answer gives `state: 'unknown'`,
  an offer `unavailable` or `views: null`, and adds no attention reason. The panel reads "Unknown".
- Attention reasons (`POPUP_ATTENTION`), for a live version not archived and not over:
  `target-not-served` (PR 1.4), `target-gone` (a category, product, store or landing page), `offer-missing`,
  `offer-ended`, `offer-not-running` (the popup is live, its offer is on hold, not started or without
  a special now), `not-seen` (live for 7 days, 0 shown in the last 7, and no other reason explains
  it) and `ends-soon` (under 3 days). A popup's own page and the command answers carry only
  `target-not-served` and the `offer-*` reasons; the other three are told by the list and the calendar.
- Views come from engagement, which storefront cannot import (a module cycle). Storefront owns the
  port `POPUP_STATS` and exports it; `EngagementModule` registers itself with `ViewPopupStats`, so the
  admin's own key and Market apply. Approximate numbers: they flag a popup, and never pick one.
- The list sorts by `views`, and the export has the columns `where`, `offer`, `views`, `rate` and
  `attention`.
- `GET storefront/admin/popups/calendar?from&to` (use case `storefront.view-popup-calendar`, popup
  read key; two instants, at most 31 days apart) answers the popups whose window touches the span,
  archived ones left out, and up to 20 `overlaps`: pairs that are draft, waiting, scheduled or live
  and could meet a buyer on the same page, screen and time, with the one offered first
  (`servedOrder`, the order of the buyer read). `complete: false`: the category tree did not answer.
  `domain/popup-overlap.ts` is pure, for the "Display order" window of PR 3.4 as well.
- Panel: columns Where, Offer, Live window, Views, Click rate, Status and Attention (Format moved
  under the name; Format, Priority and Last updated stay in the column picker), and List | Calendar
  in the title row (`?show=calendar`). The calendar draws 14 days on the Market's clock; a phone gets
  the days on which something starts or ends. Today, or the first day of a span without today, also
  names the popups that run through it and the overlaps that began earlier.
- With the PRs merged before it: the row menu has Duplicate (3.5; the copy opens), the warning bar and
  Settings (2.4) stand above both List and Calendar, and `offer-extended` (3.4) is one of the reasons.
  It hides nothing, so it can stand beside another reason and does not silence `not-seen`.
- Belongs to other PRs of the upgrade: "no translation" (4.3). Future: `FE-20261223-popup-not-seen-after-resume`,
  `FE-20261223-popup-list-reasons-in-editor`, `FE-20261223-popup-card-attention-first`.

### Lock on targets the buyer site does not show (popup upgrade PR 1.4, 23 Dec 2026)

The buyer site asks for a popup only on home, category and product pages and never sends a
delivery area (`apps/web/src/popup/popup-page.ts`), so a popup aimed at a seller store, a landing
(CMS) page or delivery areas was approved and not seen there (design finding Y5).

- Domain: `UNSERVED_PAGE_SCOPES` (`seller`, `landing`) and `AREAS_SERVED = false` in
  `domain/popups.ts`; `unservedTargets(targeting)` names each refused part with code `not-served`
  (`targeting.areas`, `targeting.pages[i].scope`). Popup upgrade PR 4.1 empties the scope list and
  PR 4.2 turns areas on; the admin panel mirrors both in `popup-types.ts`, so PRs 4.1 and 4.2
  change both places together.
- Approve and resume refuse such a version with `storefront.popup-target-not-served` (409,
  `details.fields`, one field per row). Saving and sending a draft stay allowed, so a draft can wait
  for the site. Pause is never refused.
- Popups approved before the lock are not changed: the list rows and the detail carry
  `attention: ['target-not-served']` while the popup is not archived and its window is not over
  (the live versions of those rows are read in one batch). The badge reads "Partly or not shown on
  the site": a popup aimed at home and a seller store still shows on home. The list has a **Needs attention** view (`view=attention`,
  counted by `counts.attention`) and an attention badge beside the status; the editor shows a banner.
- Editor: the Seller store and Landing page choices are disabled with "(not on the site yet)" and a
  note under a row that still holds one; the Delivery areas field is off with the reason, and stays
  open only to clear areas an old draft holds.
- Since PRs 4.1 and 4.2 every page kind and delivery areas are shown, so the points above are history:
  `AREAS_SERVED` is gone, and the lock only holds an area saved as a UUID (section "Popup upgrade PR 4.2").

### Pages super list (page editor PR 3.2, 22 Dec 2026)

Admin panel group Content, page **Pages** (`/content`). The list is a super list like Popups: views
per status (all, draft, scheduled, published, ended, archived, template default) with counts, search
(title and address), type, template, "has a draft" and last-change filters, sort, column picker,
saved filters (list key `admin.storefront.pages`, personal and shared with `STOREFRONT_PAGE_EDIT`),
row selection with CSV and XLSX export, the Market's list paging and the phone layout. New fixed
routes `GET storefront/admin/pages/list`, `.../pages/counts` and `.../pages/export` (key
`storefront.page.read`); the plain `GET storefront/admin/pages` stays for the navigation editor and
the Add to a page dialog. Rows are read once (at most 500), filtered, ordered and cut in memory
(`page-list-flow.ts`); the navigation is never a row. A page is picked by its id, or by its key
when it is a system page never changed (export `ids` takes either). No migration, no new key.
The row menu holds Edit or View, Duplicate, View on site (a page buyers can see now with a fixed
address), and with the archive key Archive (a landing page) and Delete (one never published);
Needs attention, Preview and bulk Archive are registered in `docs/future-enhancements`.

## Promotional popups (PR 3: buyer site render, 4 Dec 2026)

Code: `apps/web/src/popup/` (`popup-page.ts` path to page kind, `popup-answer.ts` checks the API
answer, `popup-memory.ts` browser memory, `promo-popup.tsx` the component, `popup-source.ts` the
server read) and `apps/web/app/api/popup/route.ts`. The browser asks `GET /api/popup?path&device`
and never the API; the route turns a category slug into its id, asks `storefront/popup` and
returns `{ popup }` (always 200, `no-store`; any failure is no popup).

- Pages: home, category (`/c/<slug>`), product (`/p/<slug>-<id>`) and, since popup upgrade PR 4.1,
  store (`/s/<slug>`) and landing page (`/l/<slug>`). Cart, checkout, sign-in,
  account, legal and every other page never get a popup (the API has no kind for them).
- Timing: `delay` (0 to 60 s), `scroll` (half the page), `second-page`, `exit-intent` (desktop only).
  One popup per visit (`sessionStorage` `mp-popup-visit`). Never while the cookie bar or a panel
  (browse, search, filters, cart, log-in, account, Deliver to, a page dialog) is open; a panel
  opening while the popup is up hides it without counting a close. A phone visitor from a search
  engine never gets a popup on the first page.
- Memory: `localStorage` key `mp-popup:<id>` = views, closedAt, clicked, keepUntil; rest days after a
  close (or never again), no return after the button, most views; keys past 120 days are pruned.
  No user id, nothing sent, not used by analytics; storage failures mean no memory.
- Look: modal centred from 700 px and a bottom sheet (max 60 % height, drag down to close) on an
  upright phone (the drag works from the handle only: `touch-action: none` plus pointer capture); a top bar is a region, one line (two on a phone) that sits above the header, pushes the page down by its measured height and scrolls away with it. Real text only, 44 px close button named
  "Close offer", Esc, backdrop click and "No, thanks"; focus goes to the heading and stays inside;
  the page is inert while a modal is open; reduced motion removes the animation; the assistant
  bubble hides while a popup is open.
- Delivery areas: section "Popup upgrade PR 4.2".
- Not here (registered in `docs/future-enhancements`): top bar without the one-time page shift, mobile picture sizes, signed-in memory, analytics (PR 4).

## Popup upgrade PR 1.2: offer, terms and ranked popups (23 Dec 2026)

Design: popup-upgrade v3 (findings Y2 and Y15, john's Q1).

- API: `GET storefront/popup` answers `popups`, up to 3 popups best first (priority, later start,
  id), each with `offerText` and `terms` when an offer is linked. An offer that is not live, has
  ended or is missing drops only its own popup; an unreadable offer does the same and keeps the
  answer out of every cache. `nextChangeAt` is the nearest popup start or end or served offer end.
  `popup` (the first of `popups`, or null) stays for a buyer site that predates the list; its
  removal is registered as FE-20261223-popup-answer-single-field.
- Buyer site: `/api/popup` answers `{ popups }` (each checked alone; an offer and its terms come
  together or the popup is dropped). The browser shows the first popup its memory allows (not
  closed within its rest, not used, not over its views). After the buyer closes any popup
  (close button, "No, thanks", Esc, backdrop, drag), no popup shows for 2 days (`localStorage`
  `mp-popup-rest` = closedAt; the button does not start it). The rest is a Market setting since
  PR 2.4.
- Modal and phone sheet: the offer's big number as a pill under the text; the button, "No, thanks"
  and the terms line (13 px, main text colour) sit in a part that never scrolls; only the picture
  and text scroll. Under 700 px height the picture is at most 96 px and the text three lines; under
  560 px, and on a phone with Large text, no picture. The dialog is described by its text, offer and
  terms (`aria-describedby`).
- Top bar: offer, headline, terms and button on one line on a desktop, two lines on a phone (offer
  and headline, then terms and button). Terms are at most two lines; when longer, a "Details"
  button opens the whole line in a small panel under the bar (Esc closes). Terms are never cut away.

## Popup upgrade PR 1.3: one contract for everything that opens (23 Dec 2026)

Design: popup-upgrade v3, section 7.2 (finding Y12). `apps/web/src/shell/open-layers.ts` lists every
layer of a buyer page with three rules; the store publishes what is open as `layers`, and the popup
and the page frame read only that. A new overlay must be added there, or it does not compile.

| Layer                                                                                            | Holds a closed popup | Closes an open popup | Page behind inert |
| ------------------------------------------------------------------------------------------------ | -------------------- | -------------------- | ----------------- |
| Cookie bar (page content, not a layer)                                                           | yes                  | no                   | no                |
| Mega menu panel (desktop)                                                                        | yes                  | no                   | no                |
| Mega menu drawer, Browse, search, filters, cart, log-in, account, Deliver to, a page's dialog    | yes                  | yes                  | yes               |
| A page window that keeps the page inert itself (enlarged product or review photo, follower gift) | yes                  | yes                  | no                |
| Assistant chat                                                                                   | yes                  | yes                  | no                |

- A popup closed by another layer does not count as a close: no rest starts. It does count as the
  popup of this visit, so it does not come back.
- The chat's open state is `assistantOpen` in the store; it goes back to closed when the widget goes
  away. A page window reports itself with `usePageWindow(open)`.
- A modal popup still switches `dialogOpen` on for the page frame, and leaves its own out when it asks
  whether to close. A top bar does not switch it on, so a page's dialog now closes an open top bar.
- Top bar: the room beside the close button follows the reading direction (it was on the wrong side in
  Persian and Arabic).
- Not here: a short pause after a layer closes, so a popup with no delay does not jump in at once;
  registered as FE-20261223-popup-pause-after-layer.

## Popup upgrade PR 2.1: numbers (23 Dec 2026)

- The site reports that a popup was shown, used or closed; engagement keeps daily counts
  (`docs/modules/engagement/notes.md`, "Popup upgrade PR 2.1"). Storefront's part is
  `StorefrontFacade.livePopup` (`storefront.view-live-popup`, in-process, `anonymous`): the number of
  the version that is live now, or null for a draft, paused, ended, archived, unknown or other-Market
  popup, all alike. A linked offer that ended a moment ago is not checked here.
- The editor of a saved popup has a Performance card: times shown, share that used the button and
  that closed it, share on phones, and a chart per day; last
  14 finished UTC days (up to yesterday, since PR 3.5) against the 14 before.
  Before the first approval it says there are no numbers yet, without a read.
- Preview (PR 2.3) reports no events. Register: `FE-20261223-popup-stats-beacon-limits`,
  `FE-20261203-promo-popup-order-attribution`.

## Popup upgrade PR 2.3: preview on the buyer site (23 Dec 2026)

Design: popup-upgrade v3, section 5.3; the mechanism is the page preview's (one-time link).

- API: `POST storefront/admin/popups/preview` takes a saved version (`popupId`, `versionId`; key
  `storefront.popup.read`) or the form as it stands (`draft`; key `storefront.popup.edit`, the checks
  of a save, no version made), and `page` (home, a category or a product). It answers `url`,
  `expiresAt` and `offer` (none, live, hidden, missing, unavailable). The link works once, for 10
  minutes, and only while the admin's session and key last. `storefront.popup_previews` keeps the
  token's SHA-256 only; an unsaved form's content leaves the table when the link is spent, and an
  hourly job deletes expired rows. Audited as `storefront.popup.preview`, without token or text.
- Site: `/popup-preview` spends the token (`POST storefront/popup-preview`), draws the real page and
  shows the popup at once over it. Memory, schedule, targeting and other panels are ignored, no event
  is counted, the button stays on the page and says where it leads. Never indexed, never cached;
  only the panel's origins may frame it. The live popup is not fetched inside any frame.
- Admin: Preview (editor header, list row menu, approval dialog) opens a window with the site in a
  frame at 1280 or 390 px, scaled to fit; Show on, Show again and Open on site each ask for a new
  link. It replaces the static side column. `PreviewModal` has a `sheet` layout for it.
- Deployment: `/popup-preview` carries a token in its query, like the page and blog previews: strip
  the query of these routes from infrastructure logs.
- Not here: language in the preview (added by PR 4.3), store and
  landing pages behind the popup (`FE-20261223-popup-preview-store-landing`).

## Popup upgrade PR 2.4: settings (24 Dec 2026)

Design: popup-upgrade v3, section 6.4. Admin: Content › Popups › Settings.

- One set per Market, insert-only in `storefront.popup_settings_versions` (the newest version counts;
  no row means the defaults): popups on, rest 2 days (0 to 30), no hold while the cart has items.
- API, each route with its own key: `GET storefront/admin/popup-settings` (`storefront.popup.read`);
  `POST …/turn-off` (`storefront.popup.pause`, takes no version, so an emergency stop never fails on
  another admin's save); `POST …/turn-on` and `PUT …` for the rest and the cart rule
  (`storefront.popup.approve`, `expectedVersion`, 409 `storefront.conflict`). The design names keys for
  the switch only; the approve key for the two rules is this PR's choice, as they change what buyers
  see. A change that changes nothing makes no version. Audited as `storefront.popup-settings.changed`
  with the values before and after.
- Off: `GET storefront/popup` answers no popup without reading any, and `StorefrontFacade` and the
  popups' own states do not change. Buyers follow within 60 seconds: the API's 10-second copy of the
  settings counts inside the answer's max-age. A popup already open stays open until the buyer closes
  it. Settings that cannot be read mean no popup, and that answer is not cached.
- Buyer site: the answer carries `globalRestDays` and `holdWithCart`; the browser applies both, so the
  answer stays free of buyer data. The rest is counted from the last close with today's number, so a
  shorter rest helps buyers who are already resting. While the cart has not been read yet, it counts
  as holding. A buyer site or API of the version before falls back to 2 days and no hold.
- Preview ignores the settings: it shows the popup also while popups are off.
- Admin: one Save sends off first, then the rules, and on last. The list shows a warning bar while
  popups are off.
- Not here: the approve, resume and bulk messages still say buyers see the popup within a minute while
  popups are off (`FE-20261224-popup-messages-while-off`).

## Popup upgrade PR 3.1: the new editor and top bar alignment (23 Dec 2026)

Design: popup-upgrade v3, sections 5.1 and 5.2, and the owner's decision of 23 Dec on alignment.

- `content.alignment` of a top bar is `center` (the default) or `start`, where a line starts: left in
  English, right in Persian and Arabic. A save of a top bar must name it (`required`), so an old form
  cannot reset it silently; a modal refuses `start` (`not-allowed-here`). Only `start` is stored and
  only `start` is in the public answer, so versions saved before read as `center`.
- Site: `start` moves the bar's text from 700px up; on a phone the text stands at the start in both
  (`FE-20261223-popup-top-bar-center-phone`).
- `/help/...` is now an allowed button path, for the Delivery notice template.
- Rollback: older code cannot read a stored version with `alignment: start` or a `/help` path.
- Admin: the editor is one file per section (`popup-section-*.tsx`) beside a section nav that marks
  what is complete and what has an error. Send for approval is off while there are unsaved changes,
  and says why. A new popup starts from a dialog: the format, and a template or a blank form. A
  template never holds an amount, percentage or date; a number typed in a text gets a warning.
- How often has presets (Gentle 1 view and 14 days, Normal 3 and 7, Persistent 5 and 3); they only
  fill `maxViews` and `restDays`, and any other pair reads as Custom. No new field in the API.
- Not here: pickers for categories, products and button paths (PR 3.2, below). The end that follows
  the offer and the order among live popups came with PR 3.4, below.

## Popup upgrade PR 3.2: pages, areas and the button picked by name (23 Dec 2026)

Design: popup-upgrade v3, section 5.5 (finding Y4). Admin panel only: no API change, no migration.

- **Where**: Every page, or Chosen pages: the home page, every category or product page, and single
  categories and products from the shared `PickerField`, each with its name and path. A category that
  is added includes its subcategories until that is turned off. The form still holds the API's rows
  (`targeting.pages`, 1 to 10); `popup-pages.ts` reads and changes them, and their order is no change.
- A wider choice (every page, every category page) takes the single ones it covers out; undoing it
  before the page is left gives them back.
- Stores and landing pages got their pickers in PR 4.1 (below).
- **Delivery areas** are picked by name since PR 4.2 (below).
- **Summary sentence** (`PopupWhereSummary`): where buyers see the popup, on which devices and in which
  areas, or why they would not see it. It names only pages the site serves.
- **Button opens**: a page, a category, a product, or a typed address of this site. Only the path is
  kept (`/c/<slug>`, `/p/<id>`; the site adds the product's name), and the kind is read back from it.
  Pages come from `GET storefront/admin/link-pages`, which asks `storefront.mega-menu.edit`: a popup
  editor without that key types the address (`FE-20261223-popup-button-pages-key`).
- Deferred from the design review: a hint to choose "Other address" for an editor without that key
  (`FE-20261224-popup-button-no-key-hint`), keeping each button kind's path while editing
  (`FE-20261224-popup-button-keep-path`), and one counter shared by the page pickers
  (`FE-20261224-popup-pages-shared-counter`).

## Popup upgrade PR 3.4: the Order card and an end that follows the offer (24 Dec 2026)

Design: popup-upgrade v3, sections 5.4, 5.6 and 5.7.

- `GET storefront/admin/popups/:id/overlaps` (use case `storefront.view-popup-overlaps`, popup read
  key) answers the approved popups, live or scheduled, that a buyer could meet on the same page,
  device and time as this one's draft (its live version when there is no draft), in the order buyers
  are offered them. Where they meet is `sharedPages` and `sharedWindow` of `domain/popup-overlap.ts`,
  the same file as the calendar of the popups list (PR 3.6); it is not `pageCovers`, which asks about
  the one page a buyer is on. Categories are read after the unit closed; when they do not answer,
  `complete` is false and only equal categories match. It is false too when 200 or more popups are
  approved, as the read stops there (the site's own read does the same).
- Each row holds `before` and `after`: the nearest priority (`prioritiesBeside`) that puts this popup
  just before or after it, ties included, or null when the other one stands at 100 or 1. The card
  only writes that number into this popup's own draft; it never changes another popup, and the move
  needs the usual save and approval. Popups of one priority can be passed together. The number field
  "Priority" is gone from the editor; `priority` in the API is unchanged.
- `endsWithOffer` (flat, beside `endsAt`; column `popup_versions.ends_with_offer`, migration 20261224110000) is refused without an offer and with the first-order discount, which has no end. A
  change of a draft with an offer must name it (`required`), as it must name the offer.
- Approval reads the offer again and fixes `popups.ends_at` = the offer's end, at most 90 days after
  the start (`offerEndAt`; an offer with no end gives the 90 days). An approved version is final, so
  its own `ends_at` stays what the editor expected: the end that counts is the popup's, and the
  detail's `live.endsAt` is that one. The audit entry of the approval holds `endsAt` and
  `endsWithOffer`.
- An offer that ends sooner hides its popup by itself, as before. One that is extended does not
  move the popup: attention `offer-extended` in the list and the editor, where one button saves a
  draft with the new end for approval.
- Admin: "End with the offer" is one switch under the dates (the design drew a ready choice as well;
  both would say the same). While it is on, the end is read-only; a ready choice turns it off.
- Rollback: older code ignores the column and reads `popups.ends_at` as always; a version it saves is
  `false`. The down migration drops the column, and with it the choice.
- Deferred (register `docs/future-enhancements`): `FE-20261224-popup-order-unsaved-form`. The end
  that approval will set is said in the Review dialog since PR 3.5.

## Popup upgrade PR 3.5: review with changes, duplicate and restore (23 Dec 2026)

Design: popup-upgrade v3, sections 6.2 and 6.3. No migration.

- `POST storefront/admin/popups/:id/duplicate` (201, `storefront.popup.edit`): a new popup named
  "<name> (copy)" (80 characters at most) whose draft copies the source's draft, else its live
  version, else its newest one (an archived popup). Its window is 7 days from the next midnight in
  the Market's zone; numbers, versions and approval are not copied.
- `POST storefront/admin/popups/:id/restore` with `{ versionNo }` (200, `storefront.popup.edit`;
  the number is in the body, as for slides): that version, dates included, becomes the next version
  and the draft. Like any save it withdraws a submission; the draft it replaces stays in the list.
  A version whose window is over can be restored and is refused later, on submit.
- Both read the source and run the draft checks again: a version that no longer passes, or whose
  library picture is gone, is `storefront.popup-version-unreadable` (409); an unknown number is
  `storefront.popup-version-not-found` (404). Audit: `storefront.popup.duplicate` (the source and
  its version) and `storefront.popup.restore` (both numbers).
- The detail also answers `submittedBy` and each version's `createdBy` (display names only, by
  identity's change-actors rule; null when identity does not answer), each version's `endsAt`, and
  `ownDraft`: the caller wrote a version since the last approval or sent the draft. It is the rule
  that approval applies (`wroteOrSent`), and approval still checks it itself.
- Admin: Review shows each changed field with the approved value and the draft's, then the parts
  with no change (`popup-changes.ts` compares what is stored, so a name that is still loading is
  never a change). A popup that was never approved lists all it holds. The draft's author can open
  Review; Approve is then off with the reason. Saved versions have Preview and Restore; Restore and
  Duplicate are off while the form has unsaved changes.
- `endsWithOffer` (PR 3.4) is copied by both commands. For a draft that ends with its offer, Review
  shows the end approval would set now (`draftToApprove`), so an extended offer reads as a change.
- The Performance card now ends yesterday: 14 finished UTC days against the 14 before them.
- Rollback: safe; copies and restored versions are ordinary versions.
- Duplicate is in the list's row menu too (added with PR 3.6). Not here: "Send back
  with a note" (`FE-20261223-popup-send-back-note`), the Picture only format in the start dialog
  (built in PR 3.7).

## Popup upgrade PR 3.3: pictures (23 Dec 2026)

Design: popup-upgrade v3, section 5.8 (finding Y6). No migration, no new permission key.

- **Phone picture**: `content.image.phone` is `{ ref }` or null, for popup windows. The ref is checked
  like the main one: a ready-made key, or an id of the Market's slide library
  (`content.image.phone.ref: not-found`). It has no words of its own: `alt` and `decorative` of the
  main picture serve both, so both must show the same thing.
- A change of a draft with a picture must name `phone` (`content.image.phone: required`), as with
  `offer`, so an older form cannot take it away silently. It is stored only when there is one.
- It is a **wide** (8:3) library picture, not the tall 4:5 one: the phone sheet shows a strip of at
  most 96px high (none on a phone under 700px high, or with large text). The tall shape is for the
  picture-only popup (PR 3.7, below).
- Public answer: `image.phone` has the fields of `image` without the words (`key`, `desktopUrl`, ...).
  When its library row is gone it is left out and phones show the main picture.
- Site: `PhoneFirstPicture` puts the phone picture in `<source media="(max-width: 699.98px)">`, the
  width at which the popup becomes a sheet. A phone picture that fails a check drops the popup, like
  every other field.
- **Library list**: `GET storefront/admin/slide-images?before=<id>` (use case
  `storefront.list-slide-images`, key `storefront.slide.read`) answers
  `{ items: [{ imageId, hasMobile, width, height, createdAt }], nextBefore }`, 24 at a time, newest
  first. Ids are UUID v7, so the primary key gives the order. Pictures of slides that are still
  drafts are in it, which is why it asks the slide key and not the popup key.
- **Editor**: Choose a picture opens `PictureLibraryDialog` (`apps/admin/src/content`, for any CMS
  form): uploaded pictures by upload time, and the 12 ready-made ones. Upload uses the sliders'
  crop window and needs `storefront.slide.edit`. Without a slide key the part is absent and the form
  says why. Nothing is saved while a picture is being sent.
- Review compares the phone picture as a row of its own; Duplicate and Restore keep it, with the same
  library check.
- Rollback: code from before this PR refuses a stored `image.phone`, so it does not serve that popup.
  Take the phone picture out (and approve), or pause the popup, before rolling back.
- Future: names, search and deleting in the library (`FE-20261223-slide-library-names-search`); the
  library window in the mega menu, slider and page editors
  (`FE-20261223-storefront-mega-menu-picture-library`).

## Popup upgrade PR 3.7: the picture-only popup (24 Dec 2026)

Design: popup-upgrade v3, section 5.9 (owner's request of 23 Dec). One designed picture is the whole
popup window and, if wanted, its link. One migration (two sizes of the slide library); no new key.

- **Content**: `content.layout` is `card` (left out of stored content) or `picture`. With `picture`,
  `content.picture` is `{ desktop: { ref }, phone: { ref } | null, description, linkPath | null }` and
  every field of a card (`eyebrow`, `headline`, `body`, `ctaLabel`, `ctaPath`, `image`) must be null
  (`not-allowed-here`). `dismissLabel` ("Not now") and `offer` are as before. A top bar cannot have it
  (`content.layout: not-allowed-here`).
- `description` (250) is required for every save, so no draft without it can be sent for approval. It
  is checked for blocked words (`content.picture.description`). `linkPath` follows the button's rules.
- A change of a draft must name `picture.phone` and `picture.linkPath` (`required`), so a form that
  does not know them cannot take them away.
- **Pictures** are uploads only. The desktop one must have the `popup` size and the phone one the tall
  4:5 `mobile` size; a ready-made key or an upload without that size is `shape`, a missing one
  `not-found`.
- **Upload**: `POST storefront/admin/slide-images` also takes `{ popup }` alone (1:1 to 4:3, at least
  800px wide) and `{ mobile }` alone (at least 640 by 800). The wide sizes are then cut from that one
  picture, so every library picture can be shown everywhere. `popup` (at most 1200px) and
  `popup-small` (at most 600px) are never cropped.
- **Library list**: `?shape=popup|mobile` answers only the pictures with that size; items have
  `hasPopup`.
- **Public answer**: `layout`, and `picture: { key, popupUrl, popupSmallUrl, width, height, phone?,
description }`; `headline`, `ctaLabel` and `href` may be null. A popup whose desktop picture is gone
  is not served; one whose phone picture is gone shows the desktop one on phones.
- **Site** (`PosterDialog` in `promo-popup.tsx`): at most 480px wide and 80% of the screen high; on
  phones centred, never a sheet, at most 70% high. The description is the name of the dialog and the
  text of the picture. The close button is first in focus, Tab goes on to the link. With an offer only
  its terms are written, under the picture (the amount is the designer's); "Not now" shows only when it
  has words. A press on the picture counts as used.
- **Editor**: the start window has "Picture only"; the crop window has the popup's shape (a picture
  between 1:1 and 4:3 keeps its own). Without a phone picture a warning says that text may be too small
  on phones. The review shows both pictures large.
- **Rollback**: an older API cannot read a stored picture-only popup and does not serve it; an older
  site drops it and shows the others. Pause such popups before rolling back. `down.sql` deletes the
  rows of the two popup sizes.
- Not here: a picture per language (`FE-20261224-popup-picture-per-language`), and the description in the popup list
  (`FE-20261224-popup-list-picture-words`).

## Popup upgrade PR 4.1: popups on store and landing pages (24 Dec 2026)

- **Site**: `popupPageOf` knows `/s/<slug>` (`seller`) and `/l/<slug>` (`landing`). The server turns the
  slug into the id from the read the page itself makes (`GET sellers/stores/:slug` `sellerId`,
  `GET storefront/landing/:slug` `page.id`), so it mostly comes from the short page-read cache. A store
  that takes no orders, an old landing address and any failed read have no popup.
- **What changes for popups that are live now**: "Every page" (`all`) covers store and landing pages
  too, so such a popup starts to show there; one approved for a store or a landing page before the
  lock starts to show as it was aimed. Neither needs a new approval.
- **Lock**: `UNSERVED_PAGE_SCOPES` is empty, so approve, resume and `target-not-served` only look at
  delivery areas (turned on by PR 4.2, below). Approval still checks that the store sells now and the page is not archived.
- **List and calendar**: `target-gone` also tells of a store that is not open to buyers now and of an
  archived landing page, in the tab count too; overlaps count both kinds of page.
- **Admin**: Stores and Landing pages are picked by name in Where, one by one: there is no "every
  store" choice (the API asks for an id); Every page covers them. The summary sentence and the Review dialog name
  them.
- The store picker needs the Sellers list's key and the landing picker `storefront.mega-menu.edit`;
  without them the names and the search do not load (`FE-20261223-popup-button-pages-key`).
- The preview still draws the home page behind a popup aimed only at a store or a landing page
  (`FE-20261223-popup-preview-store-landing`). No migration, no new key, no new API field.
- Rollback: older code does not show such a popup on those pages and lists it in Needs attention.

## Popup upgrade PR 4.3: the popup in the buyer's language (24 Dec 2026)

Design: popup-upgrade v3, sections 5.3 and 7. john's decision Q2: an untranslated popup shows
English, with a warning in the list. No migration.

- The words of a popup (small line, headline, text, button, "No thanks" text, picture description; of
  a picture-only popup its description and "Not now") are page texts of the languages module under `page.p-<popup id>.`, one key per part. A popup never
  approved is translated from its draft, an approved one from its live version; an archived popup
  has no keys. `storefront.popup-texts-changed.v1` (aggregate: the popup, no text in it) is appended
  by every save before the first approval, each approval and an archive;
  `storefront.sync-popup-texts` re-reads the popup, so a late or repeated delivery converges.
- `GET storefront/popup` takes `language` (two or three letters). Each Reviewed translation stands
  in place of its English; a missing one, a language not Published, or a store that does not answer
  is the English. The short memory of the answer is kept per language. The buyer site sends the
  language of the page (the signed-in buyer's profile), never one the browser names.
- The offer's big number and terms line: the API still writes both in English and now also answers
  the facts (`offer`: reward or price, conditions, product name, end and zone). For another language
  the site words them itself (`popup-offer-words.ts`, keys `popup.offer-*`), condition for condition;
  facts it cannot read, or a price without tax, keep the English text. Translate the new
  `popup.offer-*` keys in Content > Translations > Website; until then those words are English.
- Attention `no-translation` (list, calendar, detail and count; last in the order, since the popup is
  still shown, and it does not silence `not-seen`): an approved popup that is not over has a part
  without a Reviewed translation in a Published language. Nothing is said while only English is
  Published or the store does not answer.
- Preview: the start command takes `language` and, for the form as it stands, `popupId`; it answers
  `languages` (Published, without English) and `translation` (all, some, none, or null in English).
  A word changed in the unsaved form is shown in English: its translation is of the old one. The
  link carries both in its address and the site sends them with the token; they choose words only
  and grant nothing. The site around the popup is drawn in that language too (a header only the
  proxy sets), and in English without one, whatever the admin's own buyer language is.
- Admin: a Translations line and window in the editor's Content section (key
  `languages.translation.edit`; usable without the popup edit key), shared with the showcases
  (`src/translations/own-texts.tsx`). It writes to the same store as Content > Translations.
- Popups approved before this PR have no keys until their next approval: buyers read English and the
  list says so.
- Rollback: safe. The keys stay in the store unread; an older site ignores `offer`.
- Not here: a picture per language (`FE-20261224-popup-picture-per-language`), and the short delay
  between a save and the window (as for showcases, `FE-20261222-showcase-translation-sync-lag`).

## Popup upgrade PR 4.2: popups for delivery areas (24 Dec 2026)

- **Areas are named by code.** A ServiceArea has no UUID, so `targeting.areas` and the `area` of
  `GET storefront/popup` take its code (`greater-brisbane`). `AREAS_SERVED` is removed on both sides.
- **An area saved as a UUID** (before codes) matches no buyer: approve and resume refuse it
  (`storefront.popup-target-not-served` on `targeting.areas[i]`), the popup keeps the
  `target-not-served` attention, and it is not counted in the Order card.
- **Approval** checks that every area exists in the Market, through the ServiceArea reader of
  `sellers`: `storefront.popup-target-invalid` with `not-found`, or `unverifiable` when the areas
  cannot be read (fail closed). An area that is not open for delivery passes, so a popup can be ready
  before the opening; the picker says "No delivery now", and no buyer sees it until then.
- **Site**: the first read names no area. Its answer has `byArea: true` when an area-aimed popup could
  show on this page and device. Only then, and only when the buyer has chosen a place, does the
  server turn that postcode into an area code (`GET shipping/delivery-area`) and read again with
  `area`. A buyer without a place, outside every area, or whose place could not be checked sees only
  the popups for every area. `byArea` tells that such a popup exists, not which area.
- **Privacy** (a postcode is personal data): it is read on the server, only from the Deliver to cookie
  `sf-deliver-to`; never the guess from the network address, and never the address book. It is not in
  the browser's request, not in the answer, and not logged or cached by the popup code. It leaves
  the web server once, in the query of the internal `shipping/delivery-area` read that the address
  book, the checkout and Deliver to use as well, so infrastructure logs must not keep that query.
  The popup read and its cache only know the area code.
- A place chosen on a page counts from the next page view.
- **Admin**: Delivery areas are picked by name in Where; the summary counts them (an area saved as a UUID
  does not count, and alone it reads as not shown) and the Review dialog
  names them. The names come from `GET sellers/admin/service-areas`, which asks `sellers.seller.view`:
  without that key they do not load (`FE-20261223-popup-button-pages-key`).
- Deferred: an area archived after the approval gives no `target-gone` attention
  (`FE-20261224-popup-archived-area-attention`).
- No migration, no new permission key.
- Rollback: older code refuses to save or approve codes, never sends an area, and so does not show a popup
  aimed at an area; it lists such a popup in Needs attention.

## Guest sign-up PR 1.1: the sign-up form as a popup (25 Dec 2026)

Design: guest-sign-up v4, sections 3 to 5; john approved the build of phases 0 to 2 on 25 Dec 2026.
The data, the API, the admin editor and a preview of every step. The form works for buyers since PR 1.3
(next section). One migration (CHECKs only); no new permission key.

- **Content**: `content.layout: "sign-up"` (popup window only) is `{ headline, body, benefits,
dismissLabel }`: the headline always, at most 3 benefits of 60 characters, none twice. Every other
  field must be null (`not-allowed-here`), the offer too. The email field, the button, the small
  print, the code and the Welcome step are the site's own words, never the admin's.
- **Targeting**: `audience: "guests"` and `holdoutPercent` (0 to 50, default 50): the share of guests
  that never sees it, to compare with. **Timing**: `trigger: "page-number"` with `pageNumber` (2 to 10,
  default 3) and `delaySeconds` (default 5). These go together: a sign-up form has them and no other
  popup does.
- A popup never turns into a sign-up form or out of one (`content.layout: fixed`). A change of a draft
  must name `benefits`, `holdoutPercent`, `pageNumber` and `delaySeconds` (`required`), so a form that
  does not know them cannot put them back.
- **No end date**: `noEnd: true` instead of `endsAt`, a sign-up form only. It is stored as
  `9999-12-31T00:00:00Z`, never null, so older code still reads and sorts the row; a client may not
  send that moment. Every answer of the admin API has `noEnd` beside `endsAt`: a screen, the export
  and the audit log never show the far date. A copy of such a popup has no end either.
- **Lock**: until PR 1.3 `UNSERVED_LAYOUTS` held `sign-up`, so approve and resume refused it
  (`storefront.popup-target-not-served`, field `content.layout`). The list is empty now.
- **Public answer** (`GET storefront/popup`, from PR 1.3 on): at most one sign-up form in its own place
  beside the three others, with `signUp: { benefits, pageNumber, holdoutPercent }`. The old `popup`
  field never holds one. The buyer site drops a layout it does not know, so an older site is safe.
- **Damaged rows**: a stored version whose parts do not belong together (a form for everyone), or without
  its `holdoutPercent`, `pageNumber` or `delaySeconds`, is not served, approved or resumed. Resume
  answers `storefront.popup-version-unreadable`, for every version it cannot read; approve answers
  `validation.failed` with the part that is wrong.
- **Preview**: `popup/sign-up-preview.tsx` walks through email, code, wrong code (000000) and Welcome
  inside the one-time preview page. It sends no request and keeps nothing. `popup/sign-up-frame.tsx` is the
  look and the keyboard only, so PR 1.3 can use it with the real sign-in calls.
- The benefits are translated like the other words (parts `benefit-1` to `benefit-3`).
- **Fixed here**: the database refused every picture-only popup (PR 3.7), because
  `popup_versions_content_check` still asked for a headline and a button. The CHECK now knows each
  layout; a database test saves one of each.
- **An end for a form that ran without one**: an end is at most 90 days after the start, so turning "No
  end date" off gives it an end 30 days after its start; when that day has passed, the start becomes now.
- **Deploy**: first count `SELECT count(*) FROM storefront.popup_versions WHERE content ? 'layout'`
  (expected 0; an unknown layout stops the migration). Then the migration before the code; all API nodes on this release before an admin saves a
  sign-up form (an older node cannot read one and does not serve it).
- **Rollback**: pause sign-up forms first (none can be live before PR 1.3) and keep the relaxed CHECKs.
  `down.sql` stops while a version with a layout is stored: it never deletes one.
- Archive old endless forms: `servedAfter` reads 200 rows, the oldest start first.
- **For PR 1.4**: a change of a draft must name its new keys too (`required`). **For PR 3.1**: the buyer
  site must accept an offer on a sign-up form before the API sends one.
- **Before it is switched on**: see the next section.

## Guest sign-up PR 1.3: the popup on the buyer site (26 Dec 2026)

The form of PR 1.1 works for guests. **It is off**: no sign-up popup exists until an admin writes one and a
second person approves it, and it must not be approved before the list at the end of this section is done
(the review window says so). No migration, no new permission key.

- **Which popup** (`popup-memory.ts`, `firstAllowed`): by rank, among those this browser may see now. A
  sign-up form is for guests, so a member goes on to the next one, and nothing below it is drawn before the
  session is read, or when the API could not say who is here (`sessionUnknown`). A visit in which somebody was
  logged in gets no form any more, so none opens at a log-out (`mp-popup-member`, sessionStorage). From its page of the visit on (`pageNumber`, every page counts, per tab) it opens on the
  first page that allows popups. Before that page it keeps the visit's one place, so no lower promotion
  takes it from a guest who may still see the form. A popup ranked above it still comes first.
- **Comparison** (`comparison-group.ts`, `mp-sign-up-group` in localStorage): `A` or `B`, drawn when a
  guest reaches the form's page, B with `holdoutPercent`. Only the letter and its time, 90 days at most.
  B sees nothing, but at the moment A would see the form the browser keeps a view, a close and the global
  rest, and counts `shown` and `closed`. No letter is drawn, sent or counted with Global Privacy Control,
  with blocked storage, or in a browser somebody logged in to before; those see the form. `holdoutPercent`
  0 ends the comparison: everybody is A.
- **Steps**: `reportSignUpStep` posts to `/api/popup/sign-up-step`, each step once per showing. An
  account made with a code in the log-in dialog the guest went on to counts as `account-created` too, its other
  steps do not. The ordinary
  counts (`/api/popup/event`) go on for A; `used` is only a log-in that came of the form.
- **Form** (`sign-up-popup.tsx`): the emailed-code sign-in of the log-in dialog, shared as
  `account/use-email-code.ts`, in the window of the preview (`sign-up-frame.tsx`). A password, a forgotten
  one and a Market without codes go on in the log-in dialog with the address filled in. Google and Facebook
  show under the email when the Market has them. Once a code was asked for, a press beside the window or a
  pull does nothing; the close button and Esc work on every step.
- **Reload**: `mp-popup-sign-up` in sessionStorage (10 minutes, no address) opens the code step again, not
  as a new view. Another page of the visit does not. Closing it leaves the code itself for checkout.
- **Phone keyboard**: `use-visible-room.ts` measures `visualViewport`; the sheet is at most 90% of what the
  keyboard leaves, and the field and its button are scrolled into sight.
- **After the log-in** the page's `h1` takes the keyboard and "You're logged in" is read out.
- **Later**: a reload on the Welcome step, and a word after a log-in at Google that worked
  (`FE-20261226-sign-up-popup-welcome-reload`).
- **Memory**: a form has no end date, so its key is renewed whenever it is in an answer.
- **Deploy**: all API nodes, then the site and the admin panel. An older site drops the form.
- **Rollback**: pause the form first; an older API still serves it but refuses to resume it.
- **Before a sign-up form is approved**: bot control at the edge (`FE-20261129-edge-waf-bot-control`); the
  hourly cap of code mails sized for the traffic; the Privacy policy names the source and the comparison
  group, for accounts made anywhere on the site (the AU starting text does since 26 Dec 2026, section 4 "How
  you joined"; it must be published first); the Cookie policy names the two notes in the browser (the AU starting text does; a page published
  earlier must be changed by hand). Source totals leave out browsers without a letter, so compare by arm. A test that a used-up popup share leaves checkout sign-in
  working is in `customer-email-code.e2e.spec.ts`.

## Guest sign-up PR 1.4: the Market switch, and pictures (26 Dec 2026)

- **Switch**: the legal topic `guest-sign-up-forms` of the Adviser answers page (ADR-0073 decision 4.6; the
  Market key `guestSignUpForms` is gone). While it is closed approve and resume refuse a sign-up form (`storefront.popup-target-not-served`, `content.layout`:
  `switched-off`), the public answer has none, one approved before gets the attention `sign-up-off`, and
  `signUpForms: false` in the popup's detail lets the panel say why. Writing, previewing, sending for
  approval, pausing and archiving go on. An admin
  records the lawyer's answer with a two-step code, after the list "Before a sign-up form is approved" above.
- **Content**: `look` is `text`, `picture-text` or `designed`; the last two have `art`: `desktop` (tall 4:5,
  beside the form), `phone` (wide 8:3, above it, or null) and `description`, once for the default language
  and once per language under `byLanguage` (at most 8). `description: null` says that the picture has no
  words; only `picture-text` may. A change of a draft names `look`, `art` and `art.byLanguage`, so an older
  panel cannot drop them unseen. A form saved before reads as `text`. No migration: the content CHECK
  names no key of it, and `art` counts in the 8 KB of a version.
- **No offer** in this PR. The panel warns about an amount in a description, and the approver confirms
  that no picture promises one; nothing can read a picture, so that check is a person's. Offers came with
  PR 3.1, below.
- **Language**: a buyer sees the picture of their own language. Without one: the default language's only
  when it has no words, else the text look. The descriptions are typed beside their picture and are not
  in the translation store.
- **Library**: the tall picture is a `mobile` upload, the wide one a slide upload alone (`shape=wide`).
- **Buyer site**: the headline is always live text and names the window; the form is never on a picture;
  the code and Welcome steps have none. Beside the form from 760 by 560 px, above it on a narrower window
  700 px high (`use-art-place.ts`, in em, so larger text counts as a smaller window). The text look stands
  in with the text and the benefits when there is no room, no phone picture, "Large" text on a phone, a
  picture that fails a check or does not load, or a browser somebody logged in on before. A designed
  picture is shown whole and replaces the text and the benefits; its description describes the window.
- **Panel**: the approval shows the pictures and words of every language, and asks for a second tick when
  a picture was sent without words.
- **Deploy**: all API nodes, then site and admin. **Rollback**: pause the sign-up forms first
  and approve none until rolled forward, as an older API has no switch; it also
  cannot read a form that has `look` or `art`.

## Guest sign-up PR 3.1a: the first-order discount in the form (26 Dec 2026)

A sign-up form may promise the first-order discount, in words and on its picture. **It is off in
Australia, twice**: the legal topic `guest-sign-up-forms` is closed, and the adviser topic `platform-discounts` is closed
until an admin records the tax adviser's answer. This PR changes neither. The result card is PR 3.1b.

- **Content**: `offer` is null or `{kind: 'first-order'}`; every other kind is refused
  (`content.offer: not-allowed-here`). Beside it the server writes `offerFacts` (reward, cap, minimum
  spend) at every save and every preview of an unsaved form, read from promotions before the unit opens
  (`popup-sign-up-offer.ts`). A client that sends `offerFacts` is refused (`unknown-field`). A held discount
  is written too, so a form can be prepared while it waits. A save is refused when promotions does not
  answer (`unverifiable`), has no plain first-order discount (`not-found`) or one in percent without a cap
  (`no-cap`: the end of a month's budget could pay less than the form says). A copy and a restored
  version keep the facts of their source.
- **Approval** (`storefront.popup-target-invalid`, `content.offer`): refused when the discount does not run,
  with the reason (`tax-ruling`, `first-order-off`, `promotions-off`, `budget-too-small`), when it is another one than the kept
  one (`changed`), and when it cannot be read (`unverifiable`). Only `budget-used-up` passes: the same
  discount is back with the next month.
- **Public answer**: the form never hides with its discount. While the discount does not run, or differs in
  one cent from the kept one, the answer has the text look, no offer and no picture (`withoutDiscount`), and
  returns to the approved look by itself when both are equal again. It is one more lookup, beside those of
  the promotions, and asks for a fresh answer after 30 s at most; an unreadable discount gives the text
  look, uncached. An open form does not change.
- **Whether it may run** is only ever what promotions answers (`describeOffer`, `describeSiteOffers`).
  Storefront reads no tax setting, so moving the ruling to its topic (tax PR 1.7) changes nothing here.
- **Budget**: promotions now holds the first-order discount once what is left of the month's budget is less
  than what a page promises (`budget-used-up`, `firstOrderBudgetLeft`, shared with My rewards). This also
  hides an ordinary popup and a slide that follow the discount until the next month.
- **Attention**: a live form that is shown without its discount says `sign-up-without-offer`. The detail's
  `signUpOfferChanged` says that the form was saved with another discount; the panel then offers to save it
  again as it is, which takes the discount of now.
- **Buyer site**: the amount as a badge with the terms right under it, both written by the server. Beside
  a designed picture one small line has both. A browser somebody logged in on before is promised nothing.
- **Panel**: Offer has None and First-order discount. It says what guests see in each state, warns about an
  amount typed in a text that stays, and gives the approver the exact words to compare the pictures with.
- **No migration**: the content CHECK names no key of it, and the facts count in the 8 KB of a version.
- **Deploy**: all API nodes, then site and admin. **Rollback**: pause forms with an offer first and approve
  none until rolled forward; an older API cannot read a form that has one, and an older site drops it.

## Footer information pages (footer pages phase 0, PR 1, 7 Dec 2026)

- Ten system pages with the template `system.info` (slots `body`: text-block / image-text, 1-10;
  `faq`: one faq, optional), edit level `full`: `help` (/help), `help-delivery`, `help-returns`,
  `help-contact`, `help-certificates`, `about`, `terms`, `privacy`, `seller-guidelines`
  (/sell/guidelines) and the new `seller-terms` (/sell/terms). No migration: system pages are code;
  a row is made on the first edit.
- They are edited and published in Content › Pages like any system page, and read by the buyer
  site from `GET storefront/pages/<key>` (apps/web/src/storefront/info-page-source.ts). Never
  published (versionNo null) the route stays "coming soon" (noindex); published, it shows the
  text, "Last updated" (and "Version N" on terms, privacy and seller terms), the questions as
  `<details>` (no JavaScript) and "Still need help?". A failed read says "This page didn't load".
- Text stays text: spans are plain text, links are site paths or https only, images only the buyer
  app's ready-made pictures. The text is the admin's English until page translations land.
- Next in phase 0: second-person approval for publishing the legal pages, then translation of
  page text into the Market's languages.
- Deferred (register `docs/future-enhancements`): accepted-version record per account and
  re-acceptance after a material change; Help centre search; live chat or phone support; Express
  and Certified products pages; Unfair Trading Practices readiness before 1 July 2027.

## Legal pages need a second person (footer pages phase 0, PR 2, 7 Dec 2026)

- `terms`, `privacy`, `cookies` and `seller-terms` carry `legal: true` (SystemPageDefinition; also in the
  catalogue, the page list and the detail). john's Q5: legal pages are edited in the admin panel and
  a second person publishes them.
- `page_versions.edited_by` (uuid[], migration 20261207120000) lists every admin who changed a
  version while it was a draft, each once (CHECK: no NULL, at most 200). Drafts saved before it
  remember their creator and last editor. The publisher's own rewrite of the checked draft adds no
  editor.
- Publishing a legal page is refused with `storefront.page-own-draft` (409) when the publisher is
  the draft's creator, last editor or in `edited_by`. Other pages are unchanged (the protected
  `storefront.page.publish` key is still the only rule). The detail's `draft.editedByYou` lets the
  admin panel keep Publish off with the reason.
- The second admin also spends a fresh two-step code (step-up action `storefront.legal-page.publish`,
  admin, locked on; Hassan, PR 1753) in the unit of the publish; refused in an acting-as session.
  The admin panel's page commands go through the guarded call, so the code dialog opens and the
  publish repeats.

## Information pages in the buyer's language (footer pages phase 0, PR 3, 7 Dec 2026)

- Publishing a version of an information page (template `system.info`) appends
  `storefront.info-page-published.v1` (aggregate: the page; payload: the version number, no text).
  Storefront's own subscriber `storefront.sync-info-page-texts` (no inbox) re-reads the page's
  current published version and hands every text to languages (`LanguagesFacade.syncPageTexts`),
  so a late or repeated delivery converges.
- One text per heading, paragraph, list item, FAQ title, question and answer, and image-text
  heading, body and button label, keyed `page.<page>.<placement id>.<path>`; a legal page (terms,
  privacy, cookies, seller-terms) has no such texts: nobody translates it and buyers read it in English in every language
  (ADR-0068 decision 7, languages notes "Legal pages in English only"). Keys are of the new kind `page`: a release sync never touches them, a page sync
  never touches a code key, and they are not in the site catalogue.
- The English is an ICU message with `'`, `{`, `}`, `<`, `>` quoted. A paragraph's links become
  numbered tags (`Read our <l1>returns policy</l1>.`): a translator may move them, the checks
  refuse a missing or added one, and the address always stays the English one.
- `GET storefront/pages/:key?language=fa` answers an information page with each Reviewed
  translation in place of its English (`language` names it); a missing or unreadable text, the
  default language, or a language not Published answers the English. The buyer site passes its
  locale.
- Spans are stored trimmed; the buyer site now puts a space between them (none before closing
  punctuation), and the English message joins them the same way.
- Deferred: the page's SEO description and image alt text stay English
  (FE-20261207-storefront-info-page-seo-translation).

## Cookie policy page (translation plan PR 0.5b, 25 Dec 2026)

- System page `cookies` (`system.info`, legal) at `/cookie-policy`: what the shop keeps in a browser,
  each cookie by name with its purpose and its life. `/cookies` stays the consent settings page. A
  language's publish gate asks for it by its key `cookies`; once it is published, the gate's "No English
  yet" for it ends.
- The two pages link to each other. The link on `/cookies` shows only once the policy is published;
  the link back is built into the route, so an edit of the text cannot lose it. It is not in the
  footer: an admin can add it there or in a menu (information page "Cookie policy").
- AU has a starting text (`config/storefront-page-seeds/AU.json`). It was drafted with AI from the code's own list of cookies, and ADR-0019 R10
  leaves legal texts to people. The first line, `{{DRAFT ...}}`, and the other gap keep
  Publish refused until a person removes them. The owner decided on 27 Dec 2026 that no lawyer's
  approval is needed; the page goes live only on the owner's own word. The second admin rule applies as for every
  legal page.
- A new cookie of the buyer site needs a line in the policy and its name in the list of
  `apps/web/test/cookie-policy.spec.tsx`, which checks the AU starting text. A published page is not changed by that file: an admin
  edits it and publishes a new version.
- `sf-campaign` is named in it. Counting of campaign links must be kept off in a Market until this page
  is published there (no code checks it).

## Starting texts of the legal pages (footer pages phase 1, 8 Dec 2026)

- `config/storefront-page-seeds/<MARKET>.json` holds a Market's starting text of a system page
  (Market data, ADR-0003: the law it follows is the Market's). AU has drafts of `terms`, `privacy`
  (with the automated-decision section APP 1.7 asks for from 10 Dec 2026), `cookies` and `seller-terms`.
  Read at start-up by `FilePageSeeds` (port `PageSeeds`); a file that names an unknown or locked
  page, a slot the template lacks, a module the slot refuses or a setting its module refuses stops
  the start-up.
- Only the admin side uses it: the detail of a page never edited shows it as the draft, and the
  first change stores it as version 1. Buyers never read it: `GET storefront/pages/:key` still
  answers the template's empty defaults until a version is published, so the route stays
  "coming soon".
- The company details (MONDA PAC PTY LTD, ABN 66 703 524 752, U 10 80 Hornibrook Esp, Clontarf QLD 4019; ABR extract of 9 Dec 2026) are written into the seeds and into the AU mail layout `companyLine`. Other gaps a person must fill are written
  `{{Fee details}}` and so on (minimum age is 18 and the privacy email is support@mondapac.com.au, john 9 Dec). Publishing any page whose switched-on modules
  still hold a `{{...}}` gap is refused with `validation.failed`, field code `placeholder` (path
  `slots.<slot>[i]`); the admin panel says so. With the second-person rule above, a legal page goes
  live only once its gaps are filled, the owner says so and a second admin publishes it.
- **After the advisers' answers (26 Dec 2026).** The drafts of `terms`, `privacy` and `seller-terms` follow the
  final answers of the lawyer (3, 5, 7, 8, 10, 17, 18, 21, 22, 23, 26, 27, 32) and the tax adviser (9, 12), and the
  Review policy follows lawyer 15. For every change of them:
  - The line `{{DRAFT ... then remove this line.}}` at the top is itself a gap, so no legal page can be
    published before a person has removed it.
  - A clause about something that is not built or is switched off says "not in use yet" or "when it is
    switched on". Whoever switches it on changes the text in the same change, and also the published page.
    Not in use: invoices in the seller's name, the stop of sales 30 days after new Seller terms, the 30 and
    60 day steps without a payout account, the warning about a GST status, taking back store credit after fraud.
  - Periods come from the software: 7 and 14 days (`commissionPayouts.payoutTerms`), 730 days
    (`identity.erasedEmailMarkDays`), 90 days (the default wait of account deletion), 6 and 12 months for
    applications to sell (`sellers.applicationRetention`). `file-page-seeds.spec.ts`
    fails when one changes alone. The admin can set another wait in Settings › Account deletion: change the
    published Privacy policy first.
  - **Owner decision (27 Dec 2026)**: the drafts are approved, no further approval of a lawyer is needed, and
    the team fills the gaps. All gaps of the three drafts are filled except the names and countries of Zoom2u
    and of the hosting provider. The email provider is Amazon SES in Sydney (owner, 27 Dec 2026). Publish that line only once `mail-sending-ses` is on. The chosen values that a person may want to change: coupon stays
    used when the buyer cancels a paid order (support gives a new one by hand when the seller or we cancel),
    7 years for history, $20 million and $10 million insurance, the loss with a courier we booked is ours, money after day 90 stays held. The DRAFT line stays until the owner
    says to publish.
  - Countries come from the companies' own pages, read on 26 Dec 2026: Stripe
    (stripe.com/en-nz/legal/privacy-center), Mapbox (mapbox.com/legal/privacy), Google
    (policies.google.com/privacy/frameworks). Uber (uber.com/au/en/legal/collection-notice)
    and DoorDash (help.doordash.com, Consumer Privacy Policy AUS). Read them again before publishing.
- Help pages (footer pages phase 2, 8 Dec 2026): the same file holds AU starting texts of `help`
  (topics list and 11 questions in the `faq` slot), `help-delivery`, `help-returns` and
  `help-contact`. They have no gap and are not legal pages, so one admin publishes each: open it in
  Content › Pages, save any change once (that stores the text as the draft), then Publish. Returns
  repeats Terms section 8 word for word (no change-of-mind returns for food unless the seller's
  product page allows them), and a test keeps the two in step.
- Publish the four help pages only once the contact form and the "Help with order" box (PR #1783)
  are live: their text sends buyers to "Get help with this order" and to the contact form. Help
  centre also links `/help/certificates` (phase 3).
- Company and seller pages (footer pages phase 3, 8 Dec 2026): AU starting texts of `about`,
  `help-certificates` (Certificate labels) and `seller-guidelines`, from design v3 sections 4.5,
  5.2 and 6.1. No gap, not legal: one admin publishes each, the same way as the help pages. About
  leaves out the company details line (legal entity, ABN, address): those gaps would block the
  page, and the footer already shows the ABN from its setting. The certificate texts never name a
  certification: the platform reviews certificates, issues none and inspects no seller. Seller
  guidelines section 8 (products you can't sell) is state-neutral; the PO confirms the list before
  publishing.
- `/sell` (same phase): neutral certificate wording (benefit key `certificate`, no "halal"),
  "Mondapac" spelling, and a line above the button: creating an account accepts the Seller terms
  and Privacy policy, with a link to the Seller guidelines. The line shows only while the
  `seller-terms` page is published (`app/sell/page.tsx` reads it), so no seller is asked to accept
  terms that wait for the lawyer.
  Deferred (register `docs/future-enhancements`): the same neutral wording in the other buyer
  texts that still say "halal" (cart, seller page certificate panes, assistant).

## Showcases (phase 1 PR 1: tables, lifecycle and page link, 22 Dec 2026)

Design: `design/storefront/showcases/showcases-design-fa.html` (v5; john said «ساخت» 22 Dec).
One library of product, brand and category displays («ویترین»), set up once in the admin CMS and
placed on pages. A page holds only a `showcase` module with `{ showcaseId }`; what it shows is the
showcase's live version. Migration `20261222050000_storefront_showcases`.

- Tables: `showcases` (state `draft | live | paused | archived`, window, `live_version_id`,
  `draft_version_id`, `state_counter` that rises on every change buyers see, for their cache key),
  `showcase_versions` (closed `config` JSON, at most 16 KB, its `layout` and `source_kind` copied
  into checked columns; at most 500 per showcase), `showcase_version_items` (chosen, pinned and
  excluded ids as rows, not JSON) and `showcase_placements` (the projection of the pages'
  `showcase` modules, draft and published, rewritten in the page's own unit). Composite keys keep
  every row in its Market, and a placement row names its own page's version.
- The one draft is changed in place; a publish freezes it (a trigger refuses any later change to
  the version or its items). Scheduled and ended are derived from the window, never stored.
- Admin routes under `storefront/admin/showcases`: list and counts (views, `q`, `content`,
  `layout`, `used`), create, view (draft, live, checks, blocked-word fields, "Used on", versions),
  replace draft, duplicate, publish (names the reviewed draft version and its `updatedAt`; the
  draft changes in place, so a save after the review is refused), pause, resume, window,
  archive. Keys `STOREFRONT_SHOWCASE_READ`, `_EDIT`, `_PAUSE`, `_PUBLISH` (protected: publish,
  resume, window, archive). Pause acts at once. Every change is audited.
- A publish is refused while a check blocks it: a title or subtitle that claims a percentage,
  "cheapest" or an end time, or names a certification (certification's own `matchClaimTerms` over
  the Market's claim terms; unavailable blocks the publish); a custom colour (only `#RRGGBB`) whose text is below 4.5:1;
  fewer hand-picked items than the minimum. Site blocked words are a warning only. A resume or a
  window change of a published showcase matches its live text against today's claim terms again
  (the terms may have changed since the publish) and is refused the same way.
- Settings are closed per content type: products take every layout but tile row, filters, card
  details, a per-seller limit and a fallback source; brands and categories take tile row (and
  categories grid). A ranked list needs a best-seller source and keeps the rank order (no pins).
- Pages: at most 8 showcases on one page version (the add route answers
  `storefront.page-showcases-full`; a trigger repeats the cap). A page change refuses a showcase
  that is missing, of another Market or archived; the home `categories` slot takes only a category
  showcase (it replaces the category strip). An archive is refused while a published page shows
  the showcase (`storefront.showcase-in-use`); an archived page holds no placement rows.
- Not in this PR: the buyer read (`search` builds the products from the live version, fallback,
  de-dup and health columns; phase 1 PR 3), the admin screens with the super list's export and
  saved filters (phase 2), custom-title translations (phase 2, needs a `showcase.` key prefix in
  languages), the buyer site (phases 3 and 4). Item ids are not checked against catalog here;
  the buyer read drops ids that are not live.
- Future (register `docs/future-enhancements/items/FE-20261222-showcase-*.json`; the reason a live
  showcase is hidden, in the Showcases list: `FE-20261231-showcases-list-health`; no double gap where a
  showcase of one device only is hidden: `FE-20261231-showcase-one-device-double-gap`): RRP price,
  sponsored showcases, rank windows under 24 hours, A/B tests and customer groups, the four-image
  card, seller showcases.
- Buyer read (phase 1 PR 3): `StorefrontFacade.liveShowcases` (use case
  `storefront.view-live-showcases`, anonymous, read-only) answers the live showcases among at most 8 ids,
  in window, with the live version and `stateCounter`; search builds them (`GET search/showcases`, see
  `docs/modules/search/search.md` «Showcases read»). Presentation comes with that answer, not with
  `storefront/pages/:key`.
- Hand-picked products (marketing plan PR 2.1): `StorefrontFacade.handPickedProducts(context, ids)`
  (`storefront.view-hand-picked-products`, anonymous, and its `-system` pair, at most 50 ids) answers
  the chosen products of the published version of product showcases with the source `chosen`; a draft,
  an archived or another showcase is absent. A pause and the window do not matter. `promotions` uses
  it for a discount on a collection.
- Other pages (showcases phase 4, `apps/web`): category (top and bottom slots), product (below), Offers (top), search without results (no-results), cart (below-cart, one) and the seller store (below-header) read their layout `GET storefront/pages/<key>`, pick the `showcase` modules of those slots and ask `GET search/showcases?ids=...&category=...` once per page (`src/storefront/page-showcases.ts`, `page-showcase-source.ts`, `src/home/loaded-showcases.tsx`). The category page and the product page pass their own category, so a "this page" source shows that category's products; the product page also passes its own product (`product=<id>`, only when it is a UUID) and the API leaves it out of every showcase on the page, pinned and hand-picked too (related products phase 0; a cached answer is cut after the cache read and built again, uncached, when too few remain); a failed read draws nothing and never blocks the page. Each slot streams in behind its own `Suspense` (empty fallback), the layout and category tree reads go through the short page-read cache and one request reads them once (`React.cache`). Only `showcase` modules of those slots are drawn; the other modules of a slot (the search page's default best-sellers shelf, banners, text) are not, yet. On search the slot shows only on the Products tab with zero products. Checkout, order confirmation and account stay locked. Register: `FE-20261222-showcase-seller-store-own-products`, `FE-20261222-showcase-product-page-brand-seller-source`, `FE-20261222-showcase-deliverable-to-buyer-area`.
- Landing pages `/l/<slug>` (showcases phase 4, `apps/web/app/l/[slug]`): reads `GET storefront/landing/<slug>` (`src/storefront/landing-source.ts`). A redirect answer goes only to a path of this site; unknown, draft and archived slugs are one 404. The modules the home draws (banner as hero, shelves, showcases, seller tiles) go through `loadLayoutContent` and `HomeSections` (own h1, no home search); text, image and text and questions follow (`landingTextOf`, `InfoBody`). Brand header, product spotlight and info strip are not drawn yet: `FE-20261222-landing-brand-header-spotlight-modules`. An old or archived slug is a permanent (308) redirect, and a redirect back to the same slug is a 404; a page with no title uses the site title as its h1 and leaves the name out of the metadata. Showcases on the other pages are wrapped in `ShowcaseTracker` like the home's (phase 5 stats). Brand and category showcases on these pages and on landing pages read brand pictures like the home. A whole-page failure notice for a landing page: `FE-20261222-landing-brand-images-and-fail-page`.
- Buyer home (showcases phase 3, `apps/web`): the home reads the ids of its `showcase` modules and asks
  `GET search/showcases?ids=...` once (`src/storefront/showcase-source.ts`, `home-source.ts`); each answer is
  checked field by field and a showcase the answer lacks (or whose layout does not fit its content) leaves no
  gap. Brand and category content (part 2): Tile row for brands and categories, Grid for categories; a tile
  is a link built here from the slug (`/brands/<slug>`, `/c/<slug>`) with the brand's logo built from its image
  id (monogram when none or it fails) or the category's own picture (only from the media origin or a site path,
  else the built-in art; without `STOREFRONT_IMAGE_ORIGIN` a category picture is dropped and the built-in art shows); the name is always written. A category showcase in the home `categories` slot replaces
  the category strip (the strip is drawn only for a `category-circles` module). Subcategories of one category
  are titled with that category's name and link to it. A failed read shows one "didn't load" message. Layouts: carousel (row with
  arrows, native scroll, Tab brings a card into view; no scrollbar, and with a mouse the arrows show at
  every width, `src/slider/arrow-row.tsx`, also for the category strip; `test/sideways-rows.spec.ts` keeps
  every sideways row without a bar; a showcase has no margin of its own:
  the parent's gap spaces it, 36px and 28px under 700px, also in a layout column), grid (rows x 2/3/4/6 columns), ranked list (real ordered
  list, three places a column for each row of the setting, 1/2/3 columns), deal band (side panel; one shared
  time only when every special ends at the same instant). Colours: ready presets or the checked custom colour
  as `--sc-bg` / `--sc-fg`; cards keep their own ink. Countdown only from the special's real end
  (`ShowcaseTimer`: end date until the last 24 hours, then `22h 32m left`, last hour `32m 29s left`); a
  screen reader gets text changing once a minute; at the end the timer leaves and the page refreshes. Percent
  off only from the regular price the API sent (rounded down), "incl. any GST" always. The old `product-shelf`
  and `category-circles` modules are unchanged. Register: `FE-20261222-showcase-home-*`, `FE-20261222-showcase-answer-server-clock-and-zone`. The timer counts on the server clock (`serverNow`) and writes the end date in the Market zone when the answer carries `now` and `timeZone`; the automatic title is written from the site texts (browse menu).
- Title translations (showcases phase 2, design v5 section 5): the admin's own texts are page keys
  of languages under `showcase.<id>.` (`title`, `subtitle`, `fallback-title`; `domain/showcase-texts.ts`).
  Event `storefront.showcase-texts-changed.v1` (empty payload, version = the showcase's `rowVersion`) is
  written when an unpublished showcase's draft is saved, on publish, on archive and for a duplicate
  with a config; subscriber `storefront.sync-showcase-texts` (system) re-reads the showcase and syncs
  the live version's texts (the draft's while never published; none once archived), so a live
  showcase's English changes for translators only when it is published. `liveShowcases(context, ids,
language?)` adds `translated` (Reviewed texts only, one `pageTextsOf` read for all ids). Admin: a
  "Translations:" line under Subtitle on the edit page and the Translations window (save needs
  `languages.translation.edit`; it uses the languages save route with `expectedVersion`). With that
  key the Publish window adds a warning (never a block) naming each language with no Reviewed
  translation of the draft's exact English, and Preview has a "Title language" picker that shows the
  title as that language's buyers would. A served translation longer than twice the English limit
  (`TRANSLATION_LENGTH_FACTOR`) is not served; buyers see English. The buyer site sends the request's
  language (`getLocale`) with every `search/showcases` read (home, landing pages, system-page slots;
  `showcasesPath(ids, language)`); English sends none. Register:
  `FE-20261222-showcase-translation-sync-lag`.
- Health (phase 1 PR 3, part 2): table `storefront.showcase_health` (migration
  `20261222060300_storefront_showcase_health`; key Market and showcase; the checked live version and
  state counter, `shown` source | fallback | hidden, `reason` too-few | source-unavailable exactly
  when hidden, `item_count` 0 to 24, `checked_at`; the app role may SELECT, INSERT and DELETE, never
  UPDATE). Search's 15-minute job reads `liveShowcasesToCheck` (`storefront.live-showcases-to-check`,
  system, every live showcase, oldest first, at most 1000) and calls `recordShowcaseHealth`
  (`storefront.record-showcase-health`, system): malformed reports are refused whole; a report is kept
  only while it names the showcase's current live version and state counter; the Market's rows are
  replaced in one unit, so a showcase no longer reported loses its row. The system actor reads by id
  through the twin `storefront.view-live-showcases-system`.
- Admin list: each row has `health` (`shown`, `reason`, `itemCount`, `checkedAt`; null unless the
  showcase is live and the row names its current version and state counter, so a pause, resume or
  publish hides a stale row at once), `endsSoon` (live or scheduled, ending within 3 days) and
  `needsAttention` (hidden or on its fallback at the last check, or ends soon). View
  `needs-attention` lists those, and `counts['needs-attention']` counts them (a row is also counted
  in its status view).
- Showcase stats (showcases phase 5): views and clicks per showcase and UTC day are engagement's
  (`engagement.showcase_counts`, `POST engagement/showcases`, admin `GET engagement/admin/showcase-stats`,
  see docs/modules/engagement/notes.md); counted only while the showcase is live, read with
  `storefront.showcase.read`. The buyer home reports them through `ShowcaseTracker`; the other pages of
  phase 4 wrap their sections the same way (`FE-20261222-showcase-stats-other-pages`). Related
  products phase 4 adds two numbers to the same counts: a card put in the cart from the row
  (`data-cart-add` on the add buttons of `AddControl`, once per page view) and a view drawn from the
  row's fallback source (`ShowcaseView.fromFallback`, from the public answer's `from: 'fallback'`).
- Pickers of the showcase page (22 Dec 2026; `picker-field.tsx`, with one field each for products,
  brands and categories): the shared `SearchSelect` of `packages/ui` with pictures, over the page
  instead of in it, ticking several at once. Products search
  `GET catalog/admin/products?view=active` (latest changed first with no text), brands
  `GET catalog/admin/brands?status=active`; categories come from the category picker read and are
  filtered in the page. The same two routes take `ids` (up to 100) to name what a draft holds,
  whatever its state. The picks are ordered by a drag handle (mouse, touch, keyboard) or by Up and
  Down buttons. `commitOnClose` hands the ticks over once, for a screen that saves each change (the
  Related products card).
- Admin Showcases list (phase 2 PR 1): `GET storefront/admin/showcases/export` (use case
  `storefront.export-showcases`, key `STOREFRONT_SHOWCASE_READ`) gives the list as CSV or XLSX: the
  chosen `ids` (at most 200; an unknown id refuses the file as not found) or the view, search,
  filters and sort, at most 10,000. `columns` adds layout, pages, updated, draft. Saved filters
  (personal; shared with `STOREFRONT_SHOWCASE_EDIT`) use list key `admin.storefront.showcases`
  with the filters `content`, `layout`, `used`. The panel page `/content/showcases` (CMS ›
  Showcases) is a super list; its row commands are Publish (a dialog that reads the draft's
  checks and sends the version and `updatedAt` it read), Pause, Resume, Copy and Archive, and its
  bulk actions are Pause and Archive. The "Needs attention" view is served by the health rows above.

## Showcases: weekly recurring schedule (phase 5, 22 Dec 2026)

- A showcase may carry `recurrence` `{preset, days, from, to}` beside its window: shown to buyers only on the chosen ISO weekdays (1 Monday to 7 Sunday) from `from` to `to` (`HH:MM`, `to` up to `24:00`; a `to` earlier than `from` runs past midnight and belongs to the start day). Times are wall-clock in the Market's IANA zone (`MarketZones`, from the Market configuration); across a daylight-saving change a slot keeps its local hours.
- Presets `custom`, `weekend`, `ramadan`, `eid` are labels only: days and hours are the admin's, and the dates of Ramadan and Eid are the window the admin enters (no calendar in code). A recurrence needs an end date (`required-with-recurrence`); `ramadan` and `eid` need the start date too (`required-with-preset`). The database repeats the shape and the end date as CHECKs (`showcases_recurrence_check`, `showcases_recurrence_keys_check`).
- Set through `PUT storefront/admin/showcases/:showcase/window` (absent: unchanged, null: removed) or with a draft's window before the first publish. The check runs against the locked row, so a later window change cannot drop the end of a recurring showcase. Audit `storefront.showcase.window-change` gains `recurring` (whether one holds after the change; the days and hours are not audited, the detail shows them). A copy of a showcase starts with no window and no recurrence.
- The admin status stays the window's (a recurring showcase between slots is `live`). The buyer read (`liveShowcases`, search's 30 s cache) leaves it out between slots, and `endsAt` of a `LiveShowcase` is the nearer of the window end and the current slot end, so no cached answer outlives a slot. Without a Market zone a recurring showcase is not shown (fail closed).
- Deferred: FE-20261222-showcase-recurrence-health-between-slots (the 15-minute health check skips a recurring showcase between slots). The admin panel's controls, with a "not in a slot now" note, come in the panel PR, FE-20261222-showcase-recurrence-calendar-dates (suggest Ramadan and Eid dates from a Market calendar).

## Showcases: personal sources (phase 5, 22 Dec 2026)

- Product sources `for-you` and `recently-viewed` (`PERSONAL_SOURCES`, migration
  `20261222080000_storefront_showcase_personal_sources` widens the `source_kind` check). Carousel or
  grid only; default filters, order `source`, no per-seller cap, no fallback, no pins or left-out
  products. Publish check `personal-shown-with-consent` (warning): only buyers who allowed
  personalization and have views see it.
- The public `search/showcases` answer and its cache give such a showcase with `personal: true`
  and no items; `GET search/showcases/:id/personal` fills it for one buyer (see
  `docs/modules/search/search.md` «Personal showcases»). The buyer site part follows in its own PR.
  Register: `FE-20261222-showcase-personal-page-dedupe`.

## Showcases: sources related to the open product (related products phase 1 PR 2, 22 Dec 2026)

Design: `/mnt/project-files/design/storefront/related-products/related-products-design-fa.html` (v2).

- Product sources `similar`, `same-brand`, `same-seller`, `bought-together` (`RELATED_SOURCES`, group
  "Related to this product"; migration `20261222090000_storefront_showcase_related_sources` widens the
  `source_kind` check, with `down.sql` and its runbook). Search fills them only for the product a buyer
  has open (phase 1 PR 3; until then they find nothing and the row is hidden), reading the product's
  brand, featured seller and facets itself.
- Placement rule (application layer, like the old shelf's `bought-together` pairing): a showcase whose
  draft or live version uses a related source, as its source or its fallback, stands only on a page of
  the `system.product` template. A page draft change, a version restore and a page publish refuse it
  elsewhere (`needs-product-page` on `slots.<slot>[i].config.showcaseId`); a showcase publish is blocked
  by the check `needs-product-page` while any page of another template holds it (the editor's checks
  show it first). Both sides run under the showcase row lock.
- Settings: `hideWhenSoldOut` (toggle) exists only with a related source: hide the row while no seller
  has the open product in stock. Default off; always on for `bought-together` (`always-on` otherwise).
  `bought-together` never falls back to `similar` (a complement is not a substitute); its fallback is
  `same-seller` under its own title. `bought-together` is never a fallback (that title is for real
  pairs only). Health checks skip related sources (they depend on the open product).
- Template `system.product`: new slot `after-details` (0-1, `showcase` only) after the details and
  other sellers, before the reviews (john's Q1); `below` (0-3) stays after the reviews.
- Buyer site (phase 3 PR 6): one showcases read answers both slots (page de-duplication runs after-details
  first). `after-details` is drawn in the product page's own render with a 300 ms budget (a late or empty
  read draws nothing and nothing is inserted later); `below` streams in as before and reuses the same read.
  The public answer carries `hideWhenSoldOut`; `apps/web/src/storefront/related-rows.ts` holds the page
  rules: a product no seller has in stock (every offer at `lowStock` 0) drops the rows that hide when sold
  out ("bought together" always) and moves the first own-source `similar` row up to `after-details`, titled
  "Similar products in stock"; a phone draws three related rows at most (the fourth is desktop only).
  "Skip to reviews" precedes the row when the page has reviews. The old always-empty `similar` section of
  the product page is gone. Removed-product page Similar with the API on: `FE-20261222-related-removed-product-similar`;
  late row: `FE-20261222-related-after-details-late-row`.
- Register (design section 12): `FE-20261222-related-products-co-viewed`,
  `FE-20261222-related-products-add-all-to-cart`, `FE-20261222-related-products-seller-picks`,
  `FE-20261222-related-products-diet-preference-badge`.
- Phase 5 (22 Dec 2026): source `picked` joins `RELATED_SOURCES` (migration
  `20261222205000_storefront_showcase_picked_source`, with `down.sql` and its runbook): the related
  products an admin picked on the product form (catalog `product_links`, at most 12, admin only by
  john's Q2). Same placement rule and sold-out toggle as the other related sources; its fallbacks are
  `similar`, `same-brand` or `same-seller`.

  bulk actions are Pause and Archive. The "Needs attention" view comes with the health job.

- Admin Showcase page (phase 2 PR 2): `/content/showcases/[showcaseId]` in the admin panel. Five sections
  (Content, Products, Look, On each card, Where and when) save the whole draft with
  `PUT storefront/admin/showcases/:id`; the form sends back the settings it does not edit (a seller or
  page-context source, other filters) unchanged. The window goes with the draft only before the first
  publish; after it `Change window` calls `PUT .../window` (publish key). Preview (the shared
  `PreviewModal` of `packages/ui`) posts the unsaved form to `POST search/admin/showcase-preview` and draws
  plain cards at desktop and phone width. Add to a page reads `storefront/admin/pages` and one page, then
  `POST .../slots/:slot/modules` with a `showcase` module (needs `storefront.page.edit`; at most 8 per page,
  the API checks). Product content only until brand and category content open (PR 3). Names of the draft's
  products come from the preview: `FE-20261222-showcase-item-names-lookup`; also
  `FE-20261222-showcase-price-filters`, `FE-20261222-showcase-seller-and-page-sources` and
  `FE-20261222-showcase-preview-storefront-cards`.

- Admin showcases phase 2 PR 3a: the page editor's More menu has `Convert to showcase` on a product shelf
  (needs `storefront.showcase.edit`, and a slot that takes a `showcase` module): a draft product showcase
  with the shelf's source, title and size is made, takes the shelf's place in the page draft and the shelf is
  removed; nothing changes for buyers until the showcase and the page are both published. Sources with no
  showcase equal (tag, recently viewed, for you, bought together) are not offered. A showcase module row has
  `Open the showcase`. `PUT storefront/admin/showcases/:id` takes the optional `updatedAt` of the version the
  editor loaded; a later save by someone else answers 409 `storefront.showcase-draft-changed` (a caller that
  sends none keeps last-save-wins). Add to a page refuses a showcase the page draft already holds in the
  panel only: `FE-20261222-showcase-page-duplicate-api`.

- Admin showcases phase 2 PR 3c: the create dialog offers brand and category content. A brand showcase takes
  `Brands I choose` (a name search) or `Best selling brands` (a sales period); a category showcase takes
  `Categories I choose`, `Subcategories of one category` or `Best selling categories`. The settings that belong to products only
  (order, filters, pins, exclusions, per-seller limit, card details, fallback) are not shown, matching the API, which refuses
  them. Preview lists the tile names. In the page editor, the home category strip converts to a category showcase when it names
  its own categories (a strip of the Market's top-level categories has no showcase equal and stays).
  Chosen brands are named through the preview (brands with something on sale). Deferred: `FE-20261222-showcase-category-picker-departments`, `FE-20261222-showcase-brand-names-lookup`,
  `FE-20261222-showcase-tiles-preview-pictures`.

### Admin editor for the related sources (related products phase 2 PR 5, 22 Dec 2026)

- The showcase editor's source Select (`apps/admin/src/content/showcases/showcase-editor.tsx`) lists the four related sources in their own group «Related to the product page's product» (`SelectOption.group` in `packages/ui`, a native optgroup). Choosing one shows a note that it follows the open product and shows only on the product page, and a toggle «Hide when the product is sold out» (`config.hideWhenSoldOut`); for "Bought together" the toggle is on and fixed. A source that is not related sends no `hideWhenSoldOut` (the API refuses it).
- The fallback list offers Similar, Same brand and Same seller only beside a related source, and never Similar for "Bought together"; changing the source to a non-related one clears a related fallback.
- Preview: a related source asks for the product to imagine open (the product search of the item fields) and sends it as `product` to `POST search/admin/showcase-preview`; the API leaves that product out like the buyer read. Until it is chosen, nothing is read.
- The page editor names the `after-details` slot «After the product details»; "Add to a page" shows slot names and a clear message when the API refuses a related showcase on a page that is not a product page (`needs-product-page`).
- Register: `FE-20261222-showcase-draft-updated-at-required`, `FE-20261222-showcase-convert-dialog-reopen-after-failure`, `FE-20261222-showcase-preview-brand-name-not-retried`, `FE-20261222-showcase-related-preview-product-default`.

### Page editor phase 0: the editor tells the truth (PR 0.1, 22 Dec 2026)

- One list of modules by page: `packages/ui/src/storefront-modules/registry.json` (read through `@mondapac/ui/storefront-modules`): which module each slot of each template may hold, the slot's min and max, each module's minimum width, and the templates not offered to admins (with the reason). The API templates are the enforced rules; `apps/api/.../module-registry.spec.ts` fails when the JSON differs from them. The buyer site registers what it draws in `apps/web/src/storefront/module-renderers.ts`; `apps/web/test/module-renderers.spec.ts` fails when a template allows a module without a renderer (PR 0.2 removes the remaining known gaps listed in that test). The showcase limit of a page (`PAGE_SHOWCASE_LIMIT`) is the sum of its slots' caps in the registry.
- Home and landing pages draw every module in the order of the layout: info strip (icon, the admin's text or the site's wording, safe link), text block, image and text, questions (the first one only), and brand header (name, text, ready-made picture). A landing page no longer puts text after the shelves. A `linked` product shelf reads the products of the page's linked category; a linked seller or product has no public product read yet, so such a shelf is left out (`FE-20261222-landing-brand-header-spotlight-modules`). The product spotlight module is not drawn, so its template is listed as not offered.
- Register of deferred ideas from design section 13: the ten `FE-20261222-page-editor-*` items.

### Page editor phase 0: the other pages draw their modules (PR 0.2, 22 Dec 2026)

- Offers, category, search, seller, sellers, product and cart draw every module their slots allow, in slot order, through `apps/web/src/storefront/page-sections.ts` (`loadPageSlots`) and `LoadedShowcases` (now a slot of any module). Showcases keep their own pipeline (category, product, de-duplication, the 8 per page cap); banners (all promos, none the hero), shelves, text and questions are read and drawn as the home page draws them (`homeFrom` options `firstBannerIsHero`, `skipShelfKinds`, `views`).
- Offers: the `main` slot sits under the list; a shelf of specials is not repeated there (the list holds the specials). Search: the `top` slot (a banner) shows with every search; `no-results` only when nothing was found, so its default shelf of best sellers now shows. Sellers: the `top` slot above the list. The product `after-details` slot is still drawn by the product page's own render.
- `express` is not drawn: the page does not exist yet, so the registry lists it as not offered. A page never holds more than 8 showcases whatever its slots add up to.

### Page editor: section editor (PR 2.3)

- A page whose detail carries `draft.layout` and `layoutRules` (layout API, handoffs/page-editor/layout-api.md) is edited as sections and columns in `apps/admin/src/content/pages` (`section-editor.tsx`, `section-settings.tsx`, `layout-ops.ts`, `layout-types.ts`). A page with `layout: null` keeps the slot list.
- Every move, section add/reorder/remove and section setting is one `PUT pages/:page/draft/layout` with the editor's `layoutRevision`; module add sends `layoutRevision` and `target {sectionId, column, index}`, module edit and switch send the module `revision`, module remove sends `?layoutRevision=`. A 409 (`storefront.layout-changed`, `storefront.module-changed`, `storefront.page-has-layout`) offers a reload and clears Undo.
- Drag (dnd-kit) and the menus (Move up/down, Move to…) share `applyMove`; a column too narrow for the module (registry minimum width) is refused with the design's wording. Undo keeps the last 20 steps of the session; a removed module is re-added at its place (new id, earlier steps are re-pointed).
- Editor header: one title row with status badges and Undo, More (Duplicate, Save as layout, Archive, Delete for a page never published), Preview, Publish; why Publish is off is written under the buttons. A module row shows its type as a glyph (`@mondapac/ui/module-glyphs`, one per registry module, checked by a spec) and a label, then the module's own words (`rowText` in module-summary.ts).
- Templates the registry lists under `notOffered` (product spotlight, express) are not offered by the new-page form and are left out of the Pages list; the Offers `main` slot is named «Below the list».
- Register: `FE-20261222-page-editor-see-all-page-picker`, `FE-20261222-page-editor-remove-section-with-modules`, `FE-20261222-page-editor-drag-sections`.

### Page editor phase 2: the buyer site draws sections and columns (PR 2.2, 22 Dec 2026)

- Contract: `handoffs/page-editor/layout-api.md` (PR 2.1). `GET storefront/pages/<key>` carries `page.layout` (per slot: sections with `preset`, `width`, `background`, `spacing`, `title`, `seeAll`, `showOn`, `onPhones` and `columns[].modules` placement ids) next to `page.slots`. `layout` null or absent: every page is drawn one module after another as before; this PR changes nothing for such a page.
- `apps/web/src/storefront/page-layout.ts` checks the answer and never trusts it: an unknown preset, a column count the preset does not have, `narrow` beside columns, a background outside `none|tint|brand`, more than 3 modules in a column, a placement twice, or a "See all" that is not an internal path (or has no title) makes the section (and so the whole page) fall back to plain order, never half-way. "See all" is a fixed translated label with the section title as its accessible name.
- `homeFrom` tags each drawn section with the placement id it came from (only on a page with a layout) and keeps banners apart then. `apps/web/src/home/layout-sections.tsx` puts them in sections and columns: reading order is DOM order is column order, on phones too; an empty column leaves no hole (the others share the width by their shares); a section whose modules drew nothing leaves no title. The home slider and a related row the product page moved into a slot are not in the layout and come first, as before. Home, landing, information pages (`InfoPageContent.layout`, `faqId`) and every module slot of the other pages (`loadPageSlots` returns `{ sections, layout }`) use it.
- Phones (below 700px): columns stack; `two-per-row` is two grid columns; `swipe` is one scrolling row (`home/swipe-row.tsx`: scroll-snap, the next column partly visible, focusable, Previous and Next buttons that switch off at the row ends; it works without JavaScript). `showOn` hides by CSS. Backgrounds use only the site's own colours (`--sf-mist-soft` with ink text, `--sf-teal` with white text).
- Section title translation: built in PR 5.1 (below). Register: `FE-20261222-page-layout-hero-in-layout`.
- The best sellers shelf on an empty search (`search` slot `no-results`) is titled «Popular right now» unless the admin gave it a title; closes the title half of `FE-20261222-page-editor-offers-main-label-and-empty-search-title` (the Offers slot label stays for the admin PR).

### Page editor phase 2: sections and columns (PR 2.1, API and data, 22 Dec 2026)

- `page_versions.layout` (JSONB, nullable) and `layout_revision` (integer, from 1). Per slot, a
  layout lists sections (preset `one`, `halves`, `two-thirds-one-third`, `one-third-two-thirds`,
  `thirds`, `quarters`; width, background from the Appearance palette, spacing, title, internal
  "See all" path, show on, phone behaviour, shown) whose columns name placement ids. No layout:
  every module its own one-column section, as before; no data was migrated.
- `domain/layout.ts` checks and derives: `placements` is always rebuilt from the layout in the same
  write (every placement once; a module only in a column at least its minimum width, the same
  values as `packages/ui/src/storefront-modules/registry.json`). Limits: 20 sections, 4 columns,
  3 modules per column, 40 modules, 8 showcases. Product, cart and search: one column; legal
  pages: narrow text; a slot above a fixed block: at most 2 sections; navigation: no layout.
- `PUT /storefront/admin/pages/:page/draft/layout` stores the whole layout with the draft's
  `layoutRevision` (stale: 409 `storefront.layout-changed`). Add, remove, reorder and restore raise
  the layout revision; a module edit raises only that module's `revision` (stale: 409
  `storefront.module-changed`). The first stored layout is audited as `storefront.page.layout-convert`.
- The buyer read adds `layout` (shown sections only) next to `slots`; `slots` keeps layout order and
  leaves out modules of hidden sections, so an older buyer site still shows the right modules.
- Full contract for PR 2.2 and 2.3: /mnt/project-files/handoffs/page-editor/layout-api.md.

### Page editor: module options, Tiles and module pictures (PR 2.4, 22 Dec 2026)

- New optional settings, all absent-means-today: banner `textPlacement` (over|beside), `textAlign`, `height`; category-circles `shape`; info-strip `view`; text-block `align` and an action button (`href` and `ctaLabel`, both or neither); image-text `imageShare`; faq `columns` (1 or 2, a number); brand-header `backdrop` picture.
- New module `tiles` (main slot of home, offers, campaign-landing, brand-page; registry `minWidth: half`): `view` row or grid, 2 to 12 tiles (grid at most 4), each with `title`, `href` (internal path or https), optional tall `image` and `tone`. A swipe section may hold banners and tiles (`SWIPE_MODULES`). Audit shape of `storefront.draft.change` lists `tiles` (snapshot updated).
- Module pictures: a module may hold a slide-library picture (UUID ref). The draft refuses an id that is not in the Market (`not-found` on the field path). `publishedView` adds `desktopUrl`/`mobileUrl` (and small sizes); the buyer site accepts only the exact `/storefront/slide-images/<market>/<id>/<size>` path on the media origin.
- Upload: the admin form posts to the existing `POST storefront/admin/slide-images` (permission `storefront.slide.edit`) through a new BFF relay entry and body cap; no new API route. Tall pictures send the same file as desktop and mobile.
- Security note (for حسن): library pictures are public by unguessable id even while a page is a draft (existing slide-library behaviour). "See all" links stay internal paths only, no query, no `//host`.
- Register: `FE-20261222-page-editor-uploaded-picture-preview`, `-change-one-banner-picture`, `-tile-picture-min-width`, `-tile-picture-alt`, `-faq-columns-narrow`.

## Plan pages and plan modules (membership build PRs 1.4 and 1.5, 24 Dec 2026)

- **Pages**: system pages `club` (`/club`, buyers) and `sell-plans` (`/sell/plans`, sellers) on the
  template `system.membership` (slots `top`: banner, slider; `main`: the plan modules and the usual
  text and picture modules). Buyers get `storefront.page-not-found` until the page is published and at
  least one program it shows is live, never the template defaults.
- **Modules** `plan-cards`, `plan-comparison`, `my-membership` and `plan-calculator`, also allowed in
  `main` of `campaign-landing`. A module stores a program id and display settings only
  (`domain/modules.ts`); a price, a rate or a benefit value has no field and is refused.
- **Checks** (`domain/plan-modules.ts`): saving a module with a program checks that the program is not
  retired, that its plans are the program's own, and that `my-membership` has a buyer program.
  Publishing and scheduling check every switched-on plan module again, need a program in each
  (`needs-program`) and take at most 4 programs a page. A program that is off may be placed. The
  programs are read from memberships before the page's unit (units do not nest); when they cannot be
  read, nothing that names one is saved or published. The schedule worker does not ask again: the
  buyer read hides what is not live.
- **Buyer read**: `programs` beside `slots` holds the plans, offers and benefits in force
  (`MEMBERSHIPS_FACADE.publicProgram`; the port `PlanPrograms`). A plan module whose program is off,
  retired or has no public plan is left out of `slots` and `layout`, at once, with no new page
  version. The settings of a module never carry a number of a plan. A plan id in `planIds` or
  `featuredPlanId` that `programs` does not hold (retired, or not public) stays in the settings: PR
  1.5 draws only the plans that `programs` holds.
- **Preview**: the page as its draft has it, with every plan module. `programs` then comes from
  `previewProgram`: the draft plans when the admin who opened the link may read the plans
  (`draft: true`), else what buyers see.
- **Price warning**: `priceFields` of the page detail names the draft texts with a price or a
  percentage (any script's digits) on a page that shows plans. The editor and the Publish dialog say
  where; nothing is refused.
- **Admin**: `GET storefront/admin/plan-programs` (`storefront.page.read`) lists programs, plans and
  benefit keys by name. `apps/admin/src/content/pages/plan-fields.tsx` draws the fields.
- **Starting pages** (`config/storefront-page-seeds/AU.json`): the arrangement of the design, no
  program and no number; the FAQ answers are `{{...}}` gaps.
- **Buyer site** (PR 1.5): the routes `apps/web/app/club` and `app/sell/plans` draw the page as a
  landing page is drawn; `src/storefront/plan-source.ts` checks `programs` and turns each module into
  a section, `src/plans/` draws them. Not published or no live program: 404. A failed read, or a
  module whose program is not in the answer: "This section didn't load" with Try again. Title,
  description and `noindex` come from the page's search settings (else the site's own name for the
  page). The page is the same for everyone: "My plan" is a link to the seller panel's sign-in.
- **What the site never does**: write "Free" where a plan has no offer (it says "Everyone starts on
  this plan" for the default plan, else "No price published yet"), show a benefit key it does not know,
  or decide by the name or id of a plan. The cards have one button for the whole list, because no plan
  is bought there. Cards and table are drawn on the server and read without JavaScript; with it, a
  phone picks two plans to compare.
- **Calculator**: only for a seller program, and only while every plan carries `commission.rate`
  (`{rateBps}`) in the public answer and a fee that can be told. The default plan without an offer counts as
  no fee: everyone is on it and nothing can charge for it; any other plan without an offer has no fee
  to tell, so the calculator is not drawn. No plan does today, so nothing is
  drawn on `/sell/plans`. The buyer calculator waits for the benefits of a pass
  (`FE-20261224-plan-calculator-buyers`).
- **My membership** (`apps/web/src/account/club/my-membership.tsx`) draws the member card of the buyer
  account (`useClub`, `ClubCard`) with the admin's `signedInText`, and for a signed-out reader
  `signedOutText` (else the site's own line) with a button that opens the log-in dialog, so the buyer
  stays on the page. Who is reading is known only in the browser: the page answer stays the same for
  everyone, the card holds its place until the session is read, and without JavaScript it reads as for
  a signed-out visitor. A level that could not be read is said with Try again; a buyer the club is
  paused for sees nothing. It is left out for a seller program. The card is the buyer's one club
  (`GET memberships/me/club`), not the program the module names: with two buyer programs on at once
  they could differ (`FE-20261224-my-membership-by-program`).
- **Links**: `club` and `sell-plans` are pages a menu, the footer or a slide may name (kind
  `info-page`, `FOOTER_INFO_PAGES`). Such a link is live only while the page opens, which needs
  memberships, so `application/plan-pages.ts` asks after the unit (`withOpenPages`), or before it when
  the check is inside one (`openTargetPages`, `limitToOpen`). A new place that reads
  `publishedSystemKeys` for links must do the same; a spec checks that every use case that reads pages
  gets `PLAN_PROGRAMS`. `/sell` links to the plans only while the page opens.
- A fault of memberships reads as "no such program", so the page is a 404 for that moment
  (`FE-20261224-plan-pages-fault-is-404`).
- Register: `FE-20261224-plan-pages-create-from-program`.

## Page versions: names, changes, restore of settings, Discard draft (page editor PR 4.2, 22 Dec 2026)

Design `design/admin/page-editor/page-editor-fa.html` section 9. The Versions tab shows each version
as a Timeline card (name, state, one summary line, who and when) and, in a second view, all lines as
one Changes table.

- **Name**: `PUT storefront/admin/pages/:page/versions/:versionId/name {name}` (`storefront.page.edit`).
  Trimmed, inner spaces collapsed, at most 80 characters, no control character; `null` or empty clears
  it. Column `page_versions.name` (migration `20261223010000`, CHECK, only `name` is a new updatable
  column). Any listed version may be named; audited as `storefront.draft.change` operation `name`.
- **Changes** (`domain/version-changes.ts`, pure): each version is compared with the one before it (a
  draft with the published version; the oldest listed has no baseline). A line holds a kind, slot,
  module, a section's title and the NAMES of the settings that differ, never a value. Moves are
  counted by longest increasing run, so one module moved is one line, not everything it passed.
  Section lines exist only when both versions store a layout. The answer carries the counts, the
  total and the first 100 lines of each version.
- **Who**: `by.displayName` of the admin who last changed a draft or published a version, through
  identity's change-actors rule and only on `GET pages/:page` (named after the unit closes). `null`
  is a former team member. Account ids never leave the server.
- **Restore** `POST pages/:page/restore` takes `scope`: `content` (default) or
  `content-and-settings`. The second also copies the page settings the version held (400 `scope`
  `no-settings` when it held none; the admin offers the choice only when `hasSettings`). Slug clashes
  are still judged at publish.
- **Discard draft** `POST pages/:page/discard-draft {layoutRevision?}`: the draft is marked
  `discarded` (a version leaves only with a page that was never published) and the page goes back to its published version with no
  draft. 409 `storefront.nothing-to-discard` when there is no draft or no published version.
  A discarded version is not listed, restored, named or published. Its number and layout revision
  stay used, so the next draft starts above them and a stale editor never matches; version numbers
  therefore skip one after a discard (FE-20261222-page-draft-discard-cleanup).
- Future: FE-20261222-page-versions-changes-super-list, FE-20261222-page-versions-compare.

## Delete of a page that was never published (24 Dec 2026)

Owner decision (john, 24 Dec 2026): a landing page that was never published is deleted for good after
a confirmation; every other landing page is archived, from its editor or its row in the Pages list. A
system page has neither.

- Route `DELETE storefront/admin/pages/:page`, 204 with no body, `no-store`. Use case
  `storefront.delete-page`, protected key `storefront.page.archive` (no key of its own: whoever may
  take a live page away for good may also remove a draft). Audit `storefront.page.delete` with the
  template, the linked type and whether it was archived; never the title or the address.
- Refused with 409: `storefront.page-locked` (a system page), `storefront.page-published` (any version
  was ever published, also on an archived page) and `storefront.page-scheduled` (a publish is waiting:
  cancel it first). 404 `storefront.page-not-found` for another Market's page. An archived page that
  was never published may be deleted.
- What goes with it, in one unit of work: preview links, ended schedules, versions, redirects to the
  page, its showcase and slider placements, the page. Its address is free again.
- What stays: a menu link, mega menu assignment, slide or popup that names the page. None of them
  blocks the delete, because such a page was never live, so buyers were never sent to it; the editors
  show the reference as they show one to an archived page. Translation texts are first made by a
  publish, so there are none.
- Concurrency: edit, preview link, publish, schedule and delete all take the page row's lock first.
  Publish first: the delete answers `storefront.page-published`. Delete first: the publish answers
  `storefront.page-not-found`. A schedule run that finds no row is skipped.
- The database refuses it too (migration `20261225100000_storefront_page_delete`, `BEFORE DELETE`
  triggers, SQLSTATE 23001): a system page, a version that was ever published, a waiting or live
  schedule. The triggers bind the owner role as well, so a retention job must be designed with them.
- Panel: `page-remove-dialogs.tsx` holds the Archive and Delete dialogs for the editor and the list.
  Delete is `ConfirmAction` level 3: the page title is typed.
- Tests: `storefront-use-cases.spec.ts` (both Market fixtures) and
  `apps/api/test/db/storefront-page-delete.db-spec.ts` (triggers, races).

## Page preview (page editor PR 1.1, 22 Dec 2026)

The page editor's Preview shows the real buyer site, in a frame or a new tab, for the draft or the
published version of one page (design `design/admin/page-editor/page-editor-fa.html` section 6).

- Link: `POST storefront/admin/pages/:page/preview {version: draft|published}` (read permission
  `storefront.page.read`) mints a one-time token (`mpp1_` + 43 characters) for the signed-in admin:
  SHA-256 hash only in `storefront.page_previews`, bound to one page version, 15 minutes (a CHECK),
  one use (a conditional UPDATE of `redeemed_at`), audited as `storefront.page.preview`. Answer:
  `{url, expiresAt, version, versionNo}` with `no-store`; the url is the Market's first customer
  origin + `/page-preview?token=...`. Refusals: `storefront.preview-not-available` 409 (no such
  version, or a page the preview does not draw), `storefront.preview-unavailable` 503 (no customer
  origin).
- Read: the buyer site POSTs the token to `search/page-preview` (anonymous; the token never sits
  in an API URL). It is spent before anything is read; the admin's session must still be live and
  hold the read permission; a retired version reads as invalid. All failures answer alike
  (`search.preview-invalid` 404). The answer is the public page shape, the page's showcases (a
  never-published draft showcase drawn from its draft) and notes for the strip.
- Pages drawn: home, landing pages, information pages and the plan pages. Other system pages have no Preview yet
  (FE-20261222-page-preview-system-pages); the language choice waits for phase 5.1
  (FE-20261222-page-preview-language). An earlier or the live version is previewed from the Versions tab (phase 4.2): `POST storefront/admin/pages/:page/preview` takes `{versionId}` instead of `{version}` (never both), only for a published or earlier version of that page in that Market, never a draft or a discarded one; the link is bound to that one version like any other, answers `version: 'earlier'` once the version is retired, and a discarded version reads as invalid. Preview needs only `storefront.page.read`, so a reader sees the button too.
- Headers of `/page-preview` only: `Cache-Control: private, no-store`, `X-Robots-Tag: noindex`,
  `Referrer-Policy: no-referrer`, and `frame-ancestors <admin origin>` from
  `PAGE_PREVIEW_FRAME_ORIGINS` (`MARKET=origin`, https except *.localhost; empty: `'none'`). Every
  other path keeps `frame-ancestors 'none'` and `X-Frame-Options: DENY`. The admin allows
  `frame-src PANEL_STOREFRONT_ORIGIN` on the Content pages only; the frame is sandboxed and sends
  no Referer. Production framing needs both origins on https; Open in new tab works without it.
- Review follow-ups (Hassan, Mojtaba, Reza on PR 2097): `search/page-preview` is in the
  `public-showcases` rate class; the site takes the spent token out of the address once drawn
  (`history.replaceState`), and the cookie bar is not shown on `/page-preview`. A log in front of
  the site (load balancer, CDN) should still mask the `token` query of `/page-preview`. The frame
  has no `allow-forms`. The admin frames only `PANEL_STOREFRONT_ORIGIN` (else Open in new tab with
  a note), and start-up refuses a buyer origin equal to a panel origin (admin) or an admin origin
  equal to a buyer origin (web). Old rows: `FE-20261222-page-preview-cleanup`.
- The slider editor's Preview page (slider.md) uses the same link; it also names the slider version to draw the page with.

### Publish a page with its draft showcases (page editor 1.2, 22 Dec 2026)

- john's Q2 (22 Dec 2026): publishing a page also publishes the draft showcases it shows; each has a ticked
  checkbox in the Publish dialog that the admin can clear.
- API: `POST storefront/admin/pages/:page/publish-with-showcases`, body `{versionNo, updatedAt, showcases:
[{id, versionId, updatedAt}]}` (1 to 8, no repeats). Use case `storefront.publish-page-with-showcases` needs
  both protected keys, `storefront.page.publish` and `storefront.showcase.publish`. With nothing ticked, or
  without the showcase key, the panel uses `pages/:page/publish` and publishes the page alone.
- One write unit (`publish-page-with-showcases-flow.ts`): the certification claim terms of each ticked draft
  are matched first, outside the unit (the facade opens its own); then the page publishes (`publishPageInUnit`,
  the same checks, legal-page second admin and step-up as the page route), then each showcase in the order
  ticked (`publishPreparedShowcase`, the same checks as the showcase route). A ticked showcase must be one the
  published draft shows. One refusal rolls back everything, page included, and answers 409
  `storefront.page-showcase-refused` with `details.showcase {id, name, code, checks?}`.
- After commit: the events (information-page words, showcase texts) are outbox rows of the same unit; the
  buyers' showcase answer cache is keyed by the state counter the publish raises, so a rolled-back publish
  leaves nothing to clear. Tested on the real unit of work in
  `apps/api/test/db/storefront-publish-with-showcases.db-spec.ts`.
- Admin (`apps/admin/src/content/pages/publish-dialog.tsx`): "What changes for buyers" compares the draft
  with the published version (`publish-changes.ts`: added, removed, moved, changed with the setting names,
  shown, hidden; page settings), and "Showcases on this page" reads each showcase's detail (read key): a
  publishable draft gets the checkbox, an ended or archived one says buyers see nothing there, one with a
  blocking check stays a draft. Sections and columns (2.1) are in the change list too: with a stored
  draft layout, sections are compared by id (added with their layout, removed, moved, shown, hidden,
  changed with the setting names, "modules in its columns"); a published version without a layout
  reads as one plain section per module, so only sections that look different are listed as added.

## Page editor: module views and clicks (page editor PR 5.2, 23 Dec 2026)

Design `design/admin/page-editor/page-editor-fa.html` (Stats row). The counting backend was already
in `engagement` (block counts, `POST /engagement/blocks`, `GET /engagement/admin/block-stats`); this
PR makes the buyer site send the events and the page editor show them. No migration, no new route.

- **Page id in the public read**: `GET storefront/pages/...` answers `page.id` (the page's id; `null`
  for a system page that was never published, because defaults are not a page row). The site names the
  page and the module's placement id in each event; engagement counts it only when storefront says
  that placement is served now on that page.
- **Buyer site**: each section drawn from a module of a public page carries `block { pageId,
placementId }` (`HomeSection.block`) and is wrapped by `BlockTracker` (`display: contents`, no box).
  Shown: once per page view when half of the module was on screen; clicked: a link inside it, by the main
  or middle button. Batched like the showcase beacon (`src/storefront/block-stats.ts`): shown events wait
  1.5 s, a click goes at once, at most 20 events and 2 pages per request, nothing under Global Privacy
  Control, `credentials: omit`. The relay allows only `POST engagement/blocks` and passes no cookie either way
  (same rule as `engagement/showcases`). A showcase module is counted twice by design: as a module here,
  and as a showcase by the showcase counts.
- **Never in a preview**: only the public loaders ask for tracking (`trackBlocks`: home, landing pages,
  the module slots of the other pages). A preview or any other draft view must call the parsers without it, so no section of
  a preview carries `block` (a test pins that `homeFrom` marks nothing unless asked).
- **Admin**: each module row of the Content tab says "N views, M clicks (last 30 days)", read
  once per page (`GET engagement/admin/block-stats`, needs `storefront.page.stats`; BFF allows only `page`,
  `from`, `to`, strict shapes). A page never published asks nothing; a module the live version does not hold
  says "Not live yet"; a failed read says so instead of showing zeros. Numbers are approximate (anyone can send
  valid ids) and must not drive ranking, selection or payouts.
- Not counted yet: information pages, locked blocks, navigation (FE-20261223-page-module-stats-info-pages);
  one daily chart and other spans (FE-20261223-page-module-stats-chart-and-span); a dedicated beacon rate
  class is still FE-20261222-showcase-stats-beacon-rate-class.

### Scheduled publish with automatic return (page editor PR 4.1, 23 Dec 2026)

- john's Q3 (22 Dec 2026, design v5 section 8): an admin with `storefront.page.publish` publishes a page's
  draft at a set time and may put the version live now back up at a later time. Every page but the legal
  pages (they keep the second admin and the step-up at the moment of publishing) and the navigation.
- API: `POST storefront/admin/pages/:page/schedule` `{versionNo, updatedAt, publishAt, revertAt?}` (times
  `YYYY-MM-DDTHH:mm` in the Market's zone); `POST .../schedule-with-showcases` adds `showcases` like the
  publish route (both keys); `DELETE .../schedules/:schedule` cancels a waiting schedule, or the return of
  one that has published. `POST .../publish` (and `publish-with-showcases`) takes `schedule: keep | cancel`
  while one waits, else 409 `storefront.page-scheduled`. Refusals: 409 `page-already-scheduled` (one per
  page), `page-legal-not-scheduled`; 404 `schedule-not-found`; 400 field codes `not-a-local-time` (a skipped
  hour), `too-soon` (5 minutes), `too-far` (400 days), `before-publish` (return at least 15 minutes after),
  `nothing-to-return-to`. A repeated hour is read as its first occurrence. The page detail carries `schedule`.
- Data: `storefront.page_schedules` (migration `20261223020000_storefront_page_schedules`). The draft is
  frozen into the row when scheduled (placements, layout, pending settings, the ticked showcase drafts), so
  later edits never reach it; version states are untouched. One active (`scheduled` or `live`) row per page
  (partial unique). The app role may change only the state and run columns.
- Worker job `storefront.run-page-schedules` (every minute, system actor, injected clock): each due step in
  its own unit, page row lock then schedule row lock, so a second run or a racing cancel finds nothing.
  The publish goes through the same `publishPageInUnit` with the frozen content: the draft itself when it
  did not change since, otherwise a published copy as a new version (the draft stays a draft).
  `published_by` is the admin who scheduled it; the audit actor is the system. More than 15 minutes late:
  still published, alert `late`; past the return time: nothing published, alert `return-time-passed`. The
  return republishes the earlier version's content and page settings as a new version, unless the live
  version is no longer the one the schedule put up (alert `revert-skipped`). A refused step is rolled back
  and recorded (`failed`, `outcome_code`), alert `publish-failed` or `revert-failed`.
  After a failed return the page stays on the scheduled content: an admin restores the earlier
  version from the Versions tab and publishes it. The showcases published with a schedule are not put
  back by the return (the dialog says so).
- The end states (`done`, `cancelled`, `failed`) are final by the application only: every change
  goes through the schedule's row lock and checks the state it expects; there is no trigger.
- Alerts: event `storefront.page-schedule-alert.v1` becomes the admin notice `admin.page-schedule-alert`
  (category Pages, for holders of `storefront.page.publish`). Audit: `storefront.page.schedule`,
  `.schedule-cancel`, `.schedule-run`. Archiving a page cancels its schedule.
- Admin: the Publish dialog has "When" (now, or at a set time with the zone as field help, and "Go back to
  the current version later"); with a waiting schedule, publishing now asks keep or cancel. A banner under
  the editor header shows the schedule on every tab, with Cancel.
- The campaign window keeps its meaning but is named "Show this page from / until" (Settings tab and New
  page); a future start put on a page buyers see now shows a warning that the publish takes the page down
  until then.
- Tests: `storefront-use-cases.spec.ts` (both Market fixtures, two zones with daylight saving),
  `apps/api/test/db/storefront-page-schedules.db-spec.ts` (real unit of work and constraints).
- Future (register `docs/future-enhancements`): the showcases published by a schedule are not put back by
  the return; a showcase named only by a waiting schedule is not counted in "Used on" or the archive guard;
  the publish key is not checked again at run time; a "Scheduled" column and filter in the Pages super list;
  an alert for a late return.

## Translation of the home page, landing pages and section titles (page editor PR 5.1, 23 Dec 2026)

Design `design/admin/page-editor/page-editor-fa.html`, phase 5. The information-page translation above is extended, not copied.

- Pages with translatable texts: information pages (`page.<key>.`; not the legal pages), the home page (`page.home.`) and every landing page (`page.l-<page id>.`: the id, not the slug, so a changed slug keeps its translations; `l-` keeps the name starting with a letter as the key rule asks). Other system pages are not translated here. One function, `translationPrefixOf` (page-translation-flow.ts), decides.
- Publishing such a page records `storefront.info-page-published.v1` as before (the type name is kept for the stored events); the same subscriber `storefront.sync-info-page-texts` re-reads the page's published version and syncs its texts. A scheduled publish goes through the same publish function.
- Texts added: banner title, subtitle and button label (`<id>.title|subtitle|cta`), info-strip item text (`<id>.i<n>`), tile title (`<id>.t<n>`), the title of a product shelf, category circles and sellers-near-you (`<id>.title`). Section titles are `<prefix>section.<section id>.title`, from the section's stable id (an implied section's id is its placement id), so moving or reordering a section never loses its translation. Only shown sections are synced. An archived page is not synced again; its earlier texts stay in the languages module (nobody reads them, and an unarchived page syncs on its next publish). Publish, the scheduled publish and the automatic return all go through one function, so all three record the event.
- `GET storefront/pages/:key?language=` (home) and `GET storefront/landing/:slug?language=` answer `slots` and `layout` with each Reviewed translation in place; a missing or unreadable text, a section title over 80 characters, the default language or a language not Published answers the English. The read's server-side `textPrefix` is never sent to the buyer. The buyer site passes its locale on both reads.
- Not translated (registered): image alt texts, the preview in another language, other system pages and a landing page's SEO texts, a status hint in the section editor (`FE-20261223-page-translation-*`).

### Page editor phase 3: new page from a ready arrangement, copy a page, save as layout (PR 3.1, 23 Dec 2026)

`POST storefront/admin/pages` takes an optional `startFrom`: `{kind:'arrangement', key}`, `{kind:'copy', pageId}`
or `{kind:'saved', layoutId}`; without it the page is blank and `templateKey` is required (the other starts
refuse `templateKey`). Ready arrangements are code (`domain/page-starts.ts`: `sale-campaign`, `season-event`,
`brand-page`, `information`), carry no invented copy and are checked through `applyLayout`; the catalogue answer lists
them. A copy comes from a dynamic page's draft, else its published version, gets new ids and revision 1, and
keeps SEO and link but not slug, window or address. Saved layouts live in `storefront.page_layouts` (insert, select,
delete only; at most 50 per Market): `GET page-layouts`, `POST pages/:page/save-as-layout {name}`,
`DELETE page-layouts/:id`. Permission `storefront.page-layout.manage` (not protected) saves and deletes; listing needs
`page.read`. Audit: `storefront.page.create` gains `start`; new `storefront.page-layout.save` and `.delete`.
Admin: New page "Start from" cards, `?copy=<id>` prefill (Duplicate in the page More menu and the Pages list row
menu), Save as layout dialog. The 50-per-Market cap is checked in the application (count, then insert, no lock), so two saves at the same moment can reach 51; harmless. `placements` and `layout` are each capped at 64 KB by CHECK. Deferred: ready layouts for the home page (FE-20261223-home-ready-layouts).

## Page editor: section settings in a panel over the page (23 Dec 2026)

john's decision of 23 Dec 2026: a section's settings no longer open inside the page. **Settings** opens one modal panel from the inline end (`InspectorPanel` in `packages/ui`: 420px, full screen on a phone, the page dimmed and inert), for one section at a time, with previous and next section in its header. Each choice is still saved to the draft at once, through the same `PUT …/draft/layout`; the panel's Undo is the page's own Undo. Leaving the panel by any way first blurs the focused field, so a title or link being typed is saved. A refusal of a change is shown inside the panel, with the reload when the page changed under the editor. Layouts are picture cards; a choice that is off stays reachable by keyboard and says why (`SegmentedControl` options now take `disabled` and `reason`). No API, migration or permission change.

### Module forms in the same panel (23 Dec 2026)

Add and Edit of a module open in that panel too, without previous and next; the edited module's row is outlined. Saving stays explicit (**Save to draft**, off until something changed; a new module may be saved at once). Closing by any way, or reloading, with unsaved input asks "Discard changes?". The browser's Back button inside the app is not caught (the limit of `useUnsavedChangesGuard`). A list of more than two items (tiles, questions, info strip, text blocks) is folded, one item open at a time; a refused save opens every item it names. When the page changed under the editor, the panel stays with what was typed, Save is off and the reload is offered. No API, migration or permission change.

## Left menu of the site (Menus upgrade PR 1.1, 23 Dec 2026)

The approved Left menu of CMS › Menus is what buyers see; before, the links were fixed in the site.

- **Read** (until PR 2.2; the route was removed in PR 3.3): `GET storefront/navigation` answered each `rail` entry as
  `{ label, icon?, href }`, building `href` and leaving an entry out while its target leads nowhere: a category without products or hidden, a landing
  page that is not live, a page that is not built yet (`knownPathStatus`, shared with the footer). The admin's
  copy is not changed, so the link returns with its target. `drawer-*` slots are unchanged.
- **Live landing pages** come from the narrow repository read `liveLandingSlugs(market, ids, now)`; mega menus may use it too.
- **No cache**: the answer is `no-store` and the site reads it once per request. A later cache may hold it at most 60 seconds
  and may not be keyed on the version alone, since a target can die without a new version.
- **Site**: `leftMenuOf` (apps/web/src/storefront/site-menus.ts; it reads `GET storefront/menus` since Menus PR 2.2, see site-menus.md) keeps the admin's order. With no approved menu, a failed
  read or no live link, the menu shows `DEFAULT_LEFT_MENU` (Home, Offers, Sellers, Sell with us), never an empty column. A
  label equal to the page's own English name is shown in the buyer's language; any other label as written.
- **Browse drawer**: a shortcut whose page is not built yet is hidden by the same list (`coming-soon-pages.ts`). Since
  Menus PR 3.3 the shortcuts are the Browse menu's (site-menus.md).
- **Admin**: "Add the usual links" puts the missing usual links in the draft; nothing reaches buyers before approval.
- Deferred, in docs/future-enhancements: FE-20261223- `storefront-menus-link-badge`, `storefront-left-menu-submenu`,
  `storefront-menus-scheduling-audiences`, `storefront-menus-click-stats`, `storefront-phone-bottom-bar-cms`, and for site search
  `storefront-search-rating-ranking`, `-synonyms`, `-zero-results-page`, `-placeholder-text`, `-recent`,
  `-suggested-words-per-language`.

## Site search settings (Menus upgrade PR 1.2, 23 Dec 2026)

Settings › Storefront › **Site search** holds what the search of the buyer site offers. Each search setting is one card of
that page and one key of one document; today only **Popular searches**, a list of at most 12 words and categories in one order.

- **Document** (`domain/search-settings.ts`): `{ popular: [{ kind: 'word', text } | { kind: 'category', id }] }`. A word is 2 to
  40 characters, plain text, with single spaces; the same word (letter case aside) or category twice is refused. A blocked
  word is a warning (`blockedFields`), as in every text of the site. Words are one list for all languages in this version.
- **Table** `storefront.search_settings_versions`: insert-only, one row per save, primary key (Market, version); the newest
  row is what buyers see. No draft: a save is live at once (`expectedVersion`, `storefront.conflict` when stale). Audit
  `storefront.search-settings.changed` holds version numbers only, never a word.
- **Admin**: `GET` and `PUT storefront/admin/search-settings`, keys `storefront.search-settings.view` (not protected) and
  `storefront.search-settings.manage` (protected). The answer brings the category tree, so the page needs no catalog key.
- **Buyers**: `GET storefront/search-settings?language=` (no session, `public-catalogue` rate class, `no-store`): words, and
  each category with its name and `/c/<slug>`. A hidden or empty category is left out, asked on every read, never stored; when
  catalog cannot answer, the words still come. The site shows them in the search panel, on `/search` and under "No results";
  an empty list, or a failed read, hides only that section. A word opens its search, a category its own page.
- **The old list**: "Browse: popular and suggested" left CMS › Menus, and its slot `drawer-popular` is refused
  (`unknown-field`) by `PUT storefront/admin/navigation/draft` (removed in Menus PR 3.3). The migration copied the published list once per Market as version 1:
  the site used to search an entry's label, so an entry with its own label became a word, one without became the category. Older
  navigation versions keep the slot in their row; it is no longer read, also after a restore.
- **Roles**: a custom role that edits the menus no longer reaches this list; give it `storefront.search-settings.view`.
  The Viewer role does not hold that key either: it is at the 40-key cap of a seeded role (`FE-20261206-role-seed-viewer-key-cap`).
  Changing the list needs the protected key.
- Deferred: `FE-20261223-storefront-search-*` (listed in the section above, and `-same-name-warning`: a word and a category that
  look the same) and `FE-20261223-storefront-shell-reads-short-cache`. `FE-20261223-storefront-texts-zero-width-non-joiner`
  is done: see "Half-space in storefront texts" below.

## Half-space in storefront texts (23 Dec 2026)

Every plain text of the storefront module (the shared `text` check in `domain/fields.ts`: menus, mega menus, footer, pages,
slider, popular searches, and each translation `wordsOf` shows in their place) refuses control, format, private-use, surrogate
and separator characters, except the zero-width non-joiner and joiner (U+200C, U+200D) between two letters of a joining script,
as a Persian or Arabic word writes its half-space (`می‌خواهم`). Where they may stand is the shared kernel's plain-text rule
(`parsePlainText`, the one product texts use): a joiner inside a Latin word, at either end, beside a space or another joiner, is
still refused, and a translation that has one keeps the English. Before this a translation with a half-space always fell back to
English. Addresses, slugs, image references, codes and ids have their own checks and accept no joiner. A popular search word with
and without its half-space is one entry (the second is a `duplicate`); the admin page and the buyer app's footer reader follow the
same rule (there a digit counts as a letter too, so `۲۴‌ساعته` passes; the server's script rule already allows Persian digits).
Deferred: `FE-20261223-storefront-search-query-half-space` (the search query tokeniser still splits a word at its half-space)
and `FE-20261223-storefront-texts-invisible-letters` (U+034F and U+3164 are invisible but not format characters, so the check
still accepts them).

## Left menu and Browse menu with their own versions (Menus upgrade PR 2.1, 23 Dec 2026)

Each has its own draft, publish and versions under `storefront/admin/site-menus`: see [site-menus.md](site-menus.md).
Buyers get them since PR 2.2 and admins edit them since PRs 3.1 and 3.2; the navigation page's routes went in PR 3.3.

## Content of a marketing campaign (marketing plan PR 4.2, 24 Dec 2026)

`STOREFRONT_CAMPAIGN_FACADE.contentOf(context, kind, refs)` tells `marketing` the state of landing
pages, popups, slides and showcases linked to a campaign: name, status, own dates, whether a
published page shows it (sliders and showcases) and the delivery areas of a popup. It runs as the
caller with the read key of the kind and at most 50 pieces per call. An approved popup answers for
its approved version, a published slide for its published one. `GET storefront/admin/sliders/slide-choices`
(`storefront.slide.read`) lists every slide of the working copies for the campaign's picker. A slide
that follows an offer is judged by its slider and switch alone
(FE-20261224-marketing-slide-offer-state).

### Shown by the campaign's dates (part 2)

`CAMPAIGN_DISPLAY` is a registry like `SITE_OFFERS`: marketing registers a `CampaignDisplaySource`,
storefront imports nothing of marketing. `application/campaign-display.ts` holds the rule and is asked
outside any unit by the public popup read, the slides of a page, `liveShowcases`, `liveSlides` and
`livePopup`. A slide outside its campaign counts as switched off, so the fallback slide takes its
place. The rule itself and its switch: `docs/modules/marketing/notes.md`.

## Brand references follow a merge (Brands upgrade PR 2.2, 24 Dec 2026)

Content names a brand by its id in four kinds of place: a slide's link and a slider's "See all"; a showcase's source,
filter, fallback and hand-picked list; and the mega menu chosen for a brand's page. When catalog merges that brand,
the place names the target; when the merge is undone, it names the source again. Popups, site menus, the footer and
page modules hold no brand id (a typed `/brands/<slug>` address is a redirect of the buyer site, PR 2.4).

- `storefront.move-brand-references` (rule `system`) handles `catalog.brand-merged.v1` and
  `catalog.brand-merge-undone.v1` in one unit. It locks the mega menu settings row first, then sliders and showcases
  in id order, so two events of a Market never work at once.
- What buyers see changes only by a new published version (`published` slider version; new showcase version and a
  higher state counter), so older versions stay as they were. The editor in the history is the "no person" account of
  the slides move. A slider's draft is written again after it, still a draft, and still submitted if it was. A
  showcase's draft is changed in place and keeps the time and author of its last save, so a page schedule that pins
  it still publishes it. A paused slider or showcase stays paused.
- `storefront.brand_reference_places` keeps, for each changed place, the brand the admin chose (`base`) and the one
  written (`written`). The value is always `base` followed through the merges that are open
  (`storefront.brand_reference_merges`). So merges and Undos may be delivered late, twice or in any order, also for a
  chain (A into B, B into C), and end the same. Migration `20261225020210_storefront_brand_references`.
- A place whose value is no longer `written` was changed by an admin and is left alone. For a hand-picked list the
  whole list is the place: a list edited after the merge keeps the target after an Undo.
- A hand-picked list that holds both brands keeps the target once; an Undo gives back the same list and order. Brands
  a "bestselling brands" showcase leaves out are not moved: leaving out the source did not mean leaving out the target.
- A brand page menu goes to the target's page only when that page has no choice of its own.
- Audit `storefront.brand-references.moved` (target: the merge run) with counts. `skippedCount`: sliders and showcases
  at their 500 version limit, or with a draft that cannot be read; they keep the old brand, and the log warns.
  The admin panel shows no warning yet (register: FE-20261223-storefront-brand-references-skipped-warning).
- `storefront.view-brand-content-uses` (key `catalog.brand.read`) answers the merge impact box through catalog's
  registry: ids and the names admins gave.

Deferred (register): FE-20261223-storefront-brand-references-old-merges (merges made before the events),
FE-20261223-storefront-restore-version-merged-brand (restoring an old version that names a merged brand),
FE-20261223-storefront-brand-references-full-history (a panel warning for a skipped slider or showcase).

## Store hours for the buyer (ADR-0064; seller panel upgrade PR 1.6, 24 Dec 2026)

Behind the Market's store hours switch (settings `order-acceptance-store-hours`). Off: the site shows nothing new.

- **Where.** Store page: a status line in the header and "Opening hours" in the About tab. All stores: the "Open now"
  chip and drawer option (`open=1`, `docs/modules/search/search.md`). Cart and checkout: a status line under each
  seller; checkout also says from about when a pickup can be collected (`collectFrom`) and what to do when a store
  offers no method. Order page: a status line in the pickup address card.
- **Never old on the page.** The state comes from `GET sellers/store-openings` through the site's own
  `/api/store-hours?ids=`, both `no-store`. `useStoreHours` reads again at the next change of state, at least every
  60 seconds while the tab is visible, and when it is shown again. An answer that is out of date is hidden, not kept.
- **Never slows a page.** The store page reads the hours beside its other reads, for at most 800 ms; after that the
  browser asks. "Off", and an API without the route, are remembered for 60 seconds per Market on the site's server.
- **Words.** `messages/en.json`, `store-hours`; the same state words as the seller panel (PR 1.5). Times are on the
  store's own clock. "You can still order for later." shows only for a paused store or one closed for days that opens
  again within a week and for which the API says `takesOrdersForLater`; not said or unknown, the line is absent. A store without hours of its own shows the Market's week, as checkout judges it.
- **Payment** is never refused because a store closed. An order nobody could accept is cancelled with a reason the
  buyer page words neutrally (FE-20261224-no-deadline-cancel-reason keeps an own reason for later).

## Variant choice of the product page (panel to site links PR 6, 24 Dec 2026)

- `product/variant-picker.tsx` draws one choice per variant type of the API (`variantTypes`), in the API's order: `buttons` and `swatches` are radio groups, `dropdown` is a labelled select. A swatch always has its name beside the dot; an option without a colour shows its name only. A colour is checked again (`#RRGGBB`) before it reaches a style. The site never sorts options.
- An option that is out of stock with the other choice, or does not exist with it, is struck through and says "Out of stock" or "Not available". With ONE type it cannot be chosen. With TWO it can, because the other choice may have to change first (red comes in S only, blue in M only). The page never changes the other choice itself: for a pair nobody sells it says so, shows no price, seller, certificate or other seller, turns the buy button off and leaves `?v=` as it was.
- No `variantTypes` (an older API, one Variant, or options that do not tell the Variants apart) keeps the single list of Variant labels.
- The names are in the Market's default language, like the rest of the product read (FE-20261224-variant-type-display-language). FE-20261224-variant-structured-data-axes: the page's structured data still says every product varies by size.

## Club card and /account/club (membership plan, build PR 1.3, 24 Dec 2026)

The buyer's own level in the buyer club, on the account home, in the account menu and on
`/account/club`. Nothing of it shows, and the page is a 404, while the club is off. The API, the parts
and the rules are in docs/modules/memberships/notes.md, "The buyer's own club card".

## Offers page and a store's Offers tab (marketing plan PR 2.6, 25 Dec 2026)

- `/offers` reads `GET search/offers` (search.md "Offers page"): the stores' own offers as short lines,
  then every product that costs less now. Chips by category and by the area of the store, with counts;
  a group with one choice is left out, and the choice in use is always shown, with 0 when nothing is
  under it. The filters are in the address (`?category=<slug>&area=<code>&store=<slug>`),
  Load more keeps them, and the page stays out of the search index. `src/offers/`.
- A line is written from the offer's facts (`src/offers/store-offer-lines.tsx`), with every limit it
  has; one with a part that cannot be read is left out, never shown with fewer terms. The block says
  that the cart shows the final price. An end is written as the last day it runs, in the Market's zone.
- `/s/<slug>` has an Offers tab when the store has a live offer: its lines, its first 24 products that
  cost less, and a link to `/offers?store=<slug>`. No offer, or a failed read, means no tab.
- Deploy the API before the site: without the route the page says it could not load.

## Checkout is a document of its own (guest sign-up PR 4.1a, 26 Dec 2026)

A script that a shop page loaded must never run beside the card fields (PCI DSS 6.4.3). So the site has two
root layouts and no `app/layout.tsx`: `app/(shop)` and `app/(checkout)`. Next.js loads a full page between two
root layouts, whatever the way: a link, `router.push`, Back, Forward or the assistant. The addresses are the same.

- **Where a page goes.** Every page with card fields, and what follows a payment, is under `app/(checkout)`; all
  others, the cart too, are under `app/(shop)`. Both draw `src/shell/site-document.tsx`. **Never add
  `app/layout.tsx`**: it would join the two again (`test/two-documents.spec.ts`). A shared component must not
  load a script by itself on checkout either: put it in the shop's layout or page.
- **An unknown address** is answered by `app/global-not-found.tsx` (`experimental.globalNotFound`), because no
  layout is above both groups. It is a document of its own too.
- **Analytics.** GA4 still loads on checkout after the buyer's analytics consent, as before (FE-20261226-checkout-analytics-script).
- **What a page load forgets, and what keeps it.** The API has the cart, the log-in and an account's saved items.
  In this tab only (`sessionStorage`): `sf-checkout-draft` (delivery, notes, code), `mp.email-code` (a mailed code
  on its way) and, new in `src/shell/tab-state.ts`, `sf-stock-changes` (what Pay lowered for stock),
  `sf-guest-lists` (a guest's saved items), `sf-placed-order` (id, time and line units of the last order) and
  `sf-cart-moving` (a cart change was on its way). Never an address, an email, a token or anything of the card.
- **A cart change on its way.** Checkout's server reads the cart, so the buttons to checkout wait for the API's
  answer first (`whenCartSent`, at most 4 seconds; the button is busy, and a click, Escape or Back drops the
  move). A request already sent goes on with `keepalive` when the page leaves, and the next page reads the cart
  again; changes queued behind it are lost.
- **The wait for the new page.** After the press the old page stays until checkout's document comes. Until then the
  button is busy and the top bar shows (`openingCheckout`, `src/shell/shell-progress.tsx`), 15 seconds at most.
- **After Pay** the API empties the cart when Stripe's event arrives. Until then (10 minutes at most) the site
  shows an empty cart, only while the API's cart is exactly that order. Never one line hidden beside others: the
  API prices its whole cart. A change by the buyer, or an order that was not paid, shows the API's cart again.
  Back to the confirmation, or a reload of it, shows the order's number and state, not its lines.
- **Signed-in buyers** see the address step at once: the checkout layout reads the session and the address book
  on the server (`src/storefront/customer-source.ts`), only when the browser has a session cookie.
- **No `loading.tsx` under `app/(checkout)`.** The layout already waits for what checkout reads, so it saves no
  time (`/checkout/success` reads one order more, 3 seconds at most). With one, the page arrives hidden and the store's first update can make React draw it a second time
  beside the hidden copy (`test/loading-boundaries.spec.ts`).
- **Different for the buyer:** a page load on the way in and out, and an open assistant chat closes. The pages
  look the same.
- Real browser test: `packages/storefront-e2e/checkout-document.e2e.ts`.

## The delivery address on checkout (26 Dec 2026)

A buyer with no saved address reads one message with one button, "Add delivery address". The button and
"Change" (several addresses) open the same dialog, so nobody leaves checkout for the address book.

- **One dialog, four views** (`src/checkout/address-modal.tsx`): the list of saved addresses, find (search, map,
  current location), details, and manual. It opens on the list when an address is saved, otherwise on find. The
  page holds the draft (`useAddressDraft`): a closed dialog, or a log-in again by the same account, loses nothing.
  While an address is being saved the dialog does not close.
- **The search and the map are those of Deliver to** (`useAddressSearch`, `DeliveryMap`, `useAreaOutline`,
  `useDeviceLocation` in `src/delivery`). Without a search token the dialog has no map and opens on manual.
  Without a map token it has the search and no map.
- **A pin gives a street.** `POST shipping/address-search/address` (of the API since Connections PR 5b) answers the nearest street address to a point, only to
  a signed-in buyer and within the same limits as the search. `shipping/address-search/suburb`, which anyone may ask,
  still answers no street. The buyer is asked to check the number.
- **Only a permanent answer is saved** (Mapbox's terms, `keepUrl` in the API's shipping module): a picked address and a pin are asked once more with `keep`
  before Save. The API stores the address, never the point. A name, a phone number and the delivery notes are
  never sent to Mapbox; the dialog says what is.
- **Outside the delivery area** the dialog says so and offers another address; it cannot be saved from here.
- **After Save** the new address is chosen, the delivery methods load, and the focus is back on the button of the
  section. Pay without an address moves the focus to that button.
- **The list's map only shows** the chosen address (one search for each address chosen); its pin does not move.
- **English addresses in a right-to-left page** stand in their own direction (isolates), here and in Deliver to.
- In a staff language preview the map area says that the map did not load: the preview sends no Referer, and the
  public map token works only from known addresses (FE-20261226-language-preview-real-map).

### With no map (30 Dec 2026)

There is never a drawing in place of a map: a buyer could take it for a real one. Deliver to and the checkout dialog
follow the same rules.

| Connected | Deliver to |
| --- | --- |
| Address search and map | Search beside the map; on a phone the map is on top |
| Address search only | One column with the search. No text speaks of a map or a pin |
| Neither, API on | Suburb and Postcode are typed, a saved address is taken as it is, and `GET shipping/delivery-area` says whether we deliver there |

- **A map that cannot start** (no WebGL, a refused token, its chunk gone) leaves one line in its area, and the dialog goes on.
- **The box around the map stays** through loading, map and failure (`DeliveryMap`), so the close button over it keeps the
  keyboard focus it gets on a phone. If the focus was on the pin or a zoom button, it goes to that line.

## Google One Tap on the site (guest sign-up PR 4.1c, 26 Dec 2026)

Google's own window offers a guest who is logged in to Google to log in here. Built and switched off: the switch and
the API are in docs/modules/identity/notes.md, "Google One Tap: the API". The code is `src/one-tap/`.

- **Which document may load Google's script.** `proxy.ts` decides once per page. The same decision adds Google's
  addresses to the policy (`frame-src`, `connect-src`, `style-src`; `script-src` stays as it is, the script has the
  nonce) and sets the internal header `x-mp-one-tap`. It always drops one the browser sent. Never marked: `/checkout`
  and all under it, the previews, a missing product, store or brand, a staff language preview, a browser with Global Privacy Control, and
  every page while the switch is off or cannot be read. `SiteDocument` reads the header only with `oneTapAllowed`,
  which only `app/(shop)/layout.tsx` sets; the page for an unknown address may get the header but never loads the
  script. The browser keeps the mark of the first render, because a later one cannot
  change the policy of the document.
- **When the window opens.** A guest, once the session is read (and read again just before); agreed in the cookie
  choice; the second page of the visit or later; once a visit; on a shop page (`one-tap-pages.ts` lists them);
  nothing else open. The order is: session, `/start`, Google's script, window. So with the switch off, or consent
  withdrawn in another tab, Google's script is not loaded. It leaves when the page changes, a panel or popup opens,
  somebody logs in, or after 9 minutes. When something opens before the window does, the next moment starts the whole
  order again.
- **Several tabs** (`other-tabs.ts`). The API holds one try per browser, so a tab that asks tells the others by a
  `BroadcastChannel`: they take Google's window away, and after a press also their own "Create your account?". Not covered:
  two answers in the same second (FE-20261226-one-tap-confirm-names-address).
- **Popups win** (`src/popup/page-claim.ts`). A popup holds the page while the site asks whether there is one, while
  one waits to open by itself, and after one was shown. A popup that waits for a scroll or for the mouse to leave does not hold
  it, but takes Google's window away when it opens. Group B of the sign-up comparison holds the page at the same moments.
- **After the press.** A connected account is logged in at once. For somebody new our own window comes first (the
  address, Terms and Privacy, "Create account", "Not now"); no account exists before "Create account". An address that
  has an account leads to the log-in, and "Connect Google" waits in the account. An answer that comes after the buyer
  went to the cart, opened a panel or closed our window opens nothing, and what waits in the API is dropped; only
  `signed-in` is always finished.
- **Consent.** A fourth optional choice, `.g1` or `.g0` at the end of `sf-consent`, asked only while the switch is
  on, and saved only when the bar or the page that was answered named it. An older server cannot read a value with it and asks again, so **this release must be on every node before the
  switch**. The relay checks the choice and Global Privacy Control again (403 `one-tap.not-allowed`); only "Not now"
  always passes. Withdrawing removes `g_state`, Google's cookie on our address, and loads the page again when the script was there.
- **Relay** (`session-relay.ts`): the four routes have a scope of their own, `one-tap`: the session and the two One Tap
  cookies, never the cart or the code cookie. The guest cart is merged only after `signed-in`. The time-out is 15 seconds.
- **Card fields, second layer** (`stripe-card.ts`): in a document that has, or had, Google's script, Stripe is not
  loaded and no card field is mounted. The page loads again once; if the script is there again, the card shows its error.
- An open page keeps a loaded script until it is loaded again after the switch goes off; its calls answer 404.
- **What the script can see.** Once loaded it stays in the document while the buyer moves on inside the shop, also to the
  log-in, account, invite and email-link pages. The script inventory and the PCI adviser's note must say so.
- **Not tried: real Google.** Tests and pictures use a stand-in.

Before the switch, in this order: this release on every node (after 4.1a and 4.1b); Google's keys, with
`https://www.mondapac.com.au` under Authorized JavaScript origins; the lawyer's Privacy and Cookie policies; the PCI
adviser confirms SAQ A with this script on shop pages, and the script is in the script inventory; a trial with a real
Google account (FE-20261226-one-tap-real-google-trial). Then an admin records the lawyer's answer on `google-one-tap` in Adviser answers, and this change removes
"Off by default" from the page `buyer/account/quick-google-sign-in`.
