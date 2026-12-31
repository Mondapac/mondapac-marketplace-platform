# CMS › Sliders: the slider documents (phase 1, PR 1.1, API)

A library of sliders for the buyer site, placed on pages by a page module. Design:
`design/storefront/slider/slider-carousel-fa.html` v5 (john, 23 Dec 2026). This page is the contract the
later PRs build on:

| PR  | What                                                                       | State     |
| --- | -------------------------------------------------------------------------- | --------- |
| 1.1 | Tables, slider document, draft, submit, publish, versions, pause, switches | this page |
| 1.2 | `slider` page module, placements, public read, Hero on the site, preview  | this page |
| 1.3 | Admin list and editor                                                      | this page |
| 1.4 | Move today's slides into sliders                                           | this page |
| 1.5 | A slide that follows an offer                                              | this page |
| 2.1 | Peek and Cards views, shared scroll engine, slider on other pages          | this page |
| 2.2 | Crop, the point that stays in view, a phone picture                        | this page |
| 2.3 | Convert to slider for a Tiles row                                          | this page |
| 3.1 | Super list, Schedule, weekly times, Show on (device, categories, stores)   | this page |

Today's slides (`storefront.slides`) were moved into sliders by 1.4 (below); CMS › Slides is retired.

## The document

`{ view, display, fallbackSlideId, slides: [0-30] }`. Rules and limits: `domain/sliders.ts` (`SLIDER_LIMITS`,
also answered in `choices`). Every key is required (null where allowed) and an unknown key is refused.

| Part      | Shape                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------- |
| `view`    | `hero`, `peek`, `cards` (2.1, below)                                                                |
| `display` | `{ height: low, medium, high; indicator: dots, titles, counter; autoplay: off, desktop, everywhere; seconds: 5-10; cardsPerView: 2-6; cardShape: portrait, square, landscape, round; title: ≤60 or null; seeAll: a target or null }` |
| Slide     | `{ id, style, textSide, background, picture, label ≤40, headline ≤60, text ≤160, buttonLabel ≤24, target, when, sponsored }` |
| `style`   | `beside`, `over`, `picture-only`                                                                    |
| `background` | `plain`, `soft`, `brand`, `dark`: a role of Appearance, never a colour value                     |
| `picture` | `{ ref, alt ≤160 or null, focus, phone, languages: [≤10 { language, ref, alt }] }` or null          |
| `focus`   | `{ x, y }`, whole percent 0-100 from the top left: what stays in view (2.2)                         |
| `phone`   | `{ ref, focus }` or null: a library picture with its tall size, shown on phones (2.2)               |
| `target`  | `site-page` or `info-page` `{ key }`; `landing-page`, `category`, `product`, `seller`, `brand` `{ id }`; or null |
| `when`    | `{ kind: "always" }`, `{ kind: "dates", startsAt, endsAt }` (instants, one end may be null), `offer` (1.5) or `weekly` (3.1, below) |
| `show`    | `{ device: all, phone, desktop; categories: ≤20 ids; sellers: ≤20 ids }` (3.1, below); older versions read as everywhere |

- A slide's `id` is a version 7 UUID (the audit takes no other) the editor makes once and keeps in every
  version: the switch, and later the statistics, are kept by it. Never give one slide's id to another. A copied slider gets new ids.
- `picture.ref` is a picture of the slide image library (checked, `not-found` else) or the key of a
  ready-made picture. `languages` is for words that are inside a picture.
- Targets, their checks and the live rule are those of the mega menus (`domain/link-targets.ts`) without the
  typed kinds, plus seller and brand (`domain/slider-targets.ts`). There is no outside link (owner decision,
  23 October) and no typed path: its liveness could not be checked.
- Texts are plain: no markup and no address (`markup`, `url`). A blocked word is a warning
  (`blockedFields`), as for today's slides.
- `fallbackSlideId` names the slide that is shown only while no other one is.

A later PR that adds a key makes it required in what the editor sends and gives it a default in
`readStoredSlider`, so older versions are still served.

**What a publish needs** (`missing`, allowed in a draft): a slide; a headline for `beside` and `over`; a
picture for `over` and `picture-only`; the description of a picture-only slide in every language it has; a
target for a button.

## Versions, and what acts at once

| Table (`storefront`)  | What                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `sliders`             | name, `version` (the working copy), `published_version`, who submitted which version, `paused_at`, `archived_at`, `row_version` |
| `slider_versions`     | insert-only documents, key `(market_id, slider_id, version)`, draft or published                  |
| `slider_slide_states` | one row per slide that is switched **off**                                                        |
| `slider_images`       | insert-only: the library pictures of each version, so a used picture is never deleted             |

- Save, publish and restore append the next version and carry `expectedVersion`; a stale one is
  `storefront.conflict`. The same document again changes nothing. Rename, submit, pause and switches make no
  version.
- **Submit** marks the current version. It counts only while that version is the newest, so any later save
  takes it back.
- **Pause** (the whole slider) and a slide's **switch** act at once and are kept beside the document: a
  publish or a restore never changes them, except that a publish clears the switches of slides it no longer
  holds. A new slide is on.
- **Every write locks the slider's row first** (`SliderStore.lock`), so a publish
  and a switch at the same moment happen one after the other. Lock order for a unit that also changes a page:
  the page first, then sliders in id order. `row_version` rises only when something changed.
- Limits: 100 sliders per Market that are not archived (`slot` with a partial unique index, so it holds under
  a race), 500 versions per slider (`storefront.slider-version-limit`; copy the slider), 64 KiB per document.
- A stored document is checked again on read; a row that fails is never served.
- Archiving needs a slider that was never published or is paused (`storefront.slider-live`; a CHECK says the
  same) and that no page holds (`storefront.slider-in-use`, below). Its versions are kept.

## Live or not: asked on every read

The document never says whether a link is live. It is asked of its owner on every read (`target-facts.ts`,
shared with the mega menus); an owner that does not answer gives `unknown`, never a guess.

- **Publish** is refused while a slide that is switched on and has not ended has a link that is not live
  (`storefront.slider-incomplete`, `details.fields` with the status as code), or while more than 8 slides
  (without the fallback) would be on the site at one moment, now or later (`slides: too-many-live`).
  `unknown` answers `access.unavailable`: try again.
- **Turning a slide on** checks the same two things for the published version
  (`storefront.slider-slide-link`, `storefront.slider-too-many-live`).
- **Certification claims**: a slide never names a certification (ADR-0010: badges come only from the live
  evaluation). Certification's own matcher reads every text of the version, descriptions included, on a
  publish, a resume and a turn-on; a match is `storefront.slider-incomplete` with `claims-certification` at
  the text. When the matcher does not answer, the action is refused (`access.unavailable`).
- A target that goes away after the publish hides its slide by itself.

What a slide does now (`slideStatuses`): `live`, `standby` (the fallback while another slide is shown),
`scheduled`, `ended`, `off`, `link-problem`, `unknown`. Only `live` is drawn.

## On a page (PR 1.2)

The page module `slider` holds `{ sliderId }` and nothing else. Its places are in the shared registry
(`packages/ui/src/storefront-modules/registry.json`): Home and Offers top and main, Category and Sellers top,
campaign pages hero and main, brand pages main. It needs at least half the width. A page holds a slider once
(`already-on-page` for a second place, on every path that changes or publishes a page) and at most 6 sliders
(`too-many-sliders`; `storefront.page-sliders-full` on a single add).

- **`storefront.slider_placements`** (migration `20261223201000`) has a row per slider of a page, for its draft
  and for its published version. It is written in the unit that changes the page, by every path that changes one
  (save, restore, layout, publish, schedule, copy: `page-references.ts`). Lock order: the page, then its
  showcases, then its sliders, each in id order.
- A slider that is not in the Market or is archived is refused (`not-found`). A draft or a paused slider may be
  placed: buyers see nothing there until it is published.
- **Archive** asks this table under the slider's lock: a slider a draft or a published page holds is
  `storefront.slider-in-use` (409).

**The public read** is part of the page answer (`GET storefront/pages/:key`, `GET storefront/landing/:slug`):
`page.sliders`, at most one per slider module, no request of its own.

- Read in the page's unit, drawn after it (`slider/page-sliders.ts`, `domain/slider-public.ts`). Only slides that
  are `live` now leave the server, each with its final address, its picture for the asked language and the
  library's picture paths. No target, date, name or hidden slide is in the answer.
- A slider with no such slide, a paused one and a draft are left out, and the site draws nothing in their place.
- What owners answer about links is kept 15 seconds per process and Market, so an answer is never older than
  that plus the site's own page cache: together under the 60 seconds of the design. Pause, switch and publish
  are read from the database each time. An owner that does not answer hides its slides and is asked again.
- Landing pages are read by id, not from the list of all pages.

**On the site** (`apps/web`): `slider-source.ts` checks the answer again, `hero-slider.tsx` draws it and
`use-carousel.ts` moves it (shared with today's slider). Every slide is in the HTML and can be swiped without
JavaScript. Autoplay ends for good at the buyer's first turn of a slide; the first picture is fetched at once only
where the slider opens the page. A failed picture leaves the text on the slide's colour. While a page shows a
slider, its first banner stays a banner and does not stand in for the hero.

**Preview** (`POST search/page-preview`): a never-published slider is drawn from its draft and `sliderNotes` names
every slider buyers do not see: `draft`, `paused`, or `empty` (no slide to show now).

**In the page editor**: Add module › Slider picks one of the library (key `storefront.slide.read`); the row says
the view, the slides and how many are live, and why buyers see nothing. The switch is part of the page, so it acts
with the page's Publish. The Publish dialog names the sliders that will show nothing.

## Routes

All under `storefront/admin/sliders`, `no-store`; writes need the CSRF token. A write answers the whole admin
view. The four permissions of today's slides are reused, so no role changes; `publish` is protected.

| Route                                             | Use case                            | `storefront.slide.*` |
| ------------------------------------------------- | ----------------------------------- | -------------------- |
| `GET /`                                           | `storefront.list-sliders`           | `read`               |
| `GET /:id`                                        | `storefront.view-slider`            | `read`               |
| `POST /` `{ name, start }` (201)                  | `storefront.create-slider`          | `edit`               |
| `PUT /:id/draft` `{ expectedVersion, document }`  | `storefront.save-slider-draft`      | `edit`               |
| `PUT /:id/name` `{ name }`                        | `storefront.rename-slider`          | `edit`               |
| `POST /:id/submit` `{ expectedVersion }`          | `storefront.submit-slider`          | `edit`               |
| `POST /:id/restore` `{ expectedVersion, version }` | `storefront.restore-slider-version` | `edit`              |
| `POST /:id/archive` `{ expectedVersion }` (204)   | `storefront.archive-slider`         | `edit`               |
| `POST /:id/publish` `{ expectedVersion }`         | `storefront.publish-slider`         | `publish`            |
| `POST /:id/pause`                                 | `storefront.pause-slider`           | `pause`              |
| `POST /:id/resume`                                | `storefront.resume-slider`          | `publish`            |
| `GET /:id/pages`                                  | `storefront.list-slider-pages`      | `read` ¹             |
| `POST /:id/page-preview` `{ pageId }`             | `storefront.start-slider-page-preview` | `read` ¹          |
| `POST /:id/slides/:slideId/turn-off`              | `storefront.turn-slide-off`         | `pause`              |
| `POST /:id/slides/:slideId/turn-on`               | `storefront.turn-slide-on`          | `publish`            |

¹ and `storefront.page.read`: they show a page.

`start` is `{ kind: "empty" }` or `{ kind: "copy", sliderId }` (that slider's working copy). The shapes of the
list and the slider are in `application/slider/slider-views.ts` and in OpenAPI. In `slides` (by slide id) `on`
is the switch, `link` the target of the draft and `site` what the published copy does now.

Audit: `storefront.slider.created`, `.draft-saved`, `.submitted`, `.published`, `.restored`, `.renamed`,
`.paused`, `.resumed`, `.slide-switched`, `.archived`, `.page-preview`, with ids, versions, counts and the switch, never a text.

## The admin list and editor (1.3)

`apps/admin/src/content/sliders`, pages `/content/sliders` and `/content/sliders/:sliderId`, menu CMS › Sliders
(key `storefront.slide.read`). The list is a plain table; it becomes a super list in phase 3 (a Market has at
most 100 sliders). Texts are in `content.sliders` of `messages/en.json`.

- **One draft on the page.** The preview window, the slide rows, the slide panel and the Display tab all edit the same
  draft; Save draft sends it whole with the `version` it was read at. The panel's Done only closes the panel.
- **Preview slider** is a button in the header, before Pause and Publish, and in the footer of a slide's panel (john, 24 Dec
  2026: a window opened with a button, instead of the preview the design kept at the top of the page). It opens the
  shared `PreviewModal` with Desktop, Tablet, Phone and **Show as on**, drawn from the draft on the screen with its
  unsaved changes. From the header it starts on the first slide buyers get; from a panel on that slide, over the panel.
  The small phone drawing in the panel still follows the typing. A slide without a picture (`beside` may be published
  so) and a picture that cannot be loaded each say so.
- **What acts at once** (a row's switch, Pause, Resume) answers the whole view. `withLiveState` takes only the
  live state from it when the answer is a version ahead: the unsaved draft stays, and the next save is still
  refused as a conflict instead of overwriting the other admin's work.
- A row has a switch only when its slide is published, and the switch is locked while the published link is broken (Fix
  link opens the panel at the link). Undo is offered only to an admin who holds the opposite key.
- **Link**: the shared pickers of `src/shared/picker` (pages, categories, products, brands) and the new
  `StorePickerField`. It reads `POST sellers/admin/sellers/list`, which takes `ids` since this PR (at most 100,
  only with the tab `all` and no other filter), so a picked store is shown by name. Stores and brands are
  offered only with `sellers.seller.view` and `catalog.brand.read`.
- **Pictures** are uploaded to the slide image library (`library-picture.ts`). The 12 ready-made pictures are
  copied from `apps/web/public/placeholders`: a panel imports nothing from another app.
- **Relay**: every route above is in `apps/admin/src/server/bff.ts`; a draft may be 60 KiB there (the API's JSON
  limit is 64 kB), other bodies 16 KiB.
- `DocumentDialog` (`src/content/document-dialog.tsx`) is the command dialog of the mega menus and the sliders.
- Screenshots without an API: `apps/admin/test/sliders-shots`.

A list of the pages a slider is used on is not built yet (`FE-20261223-storefront-slider-where-used`). A slider's row
on a page opens this editor with **Edit slides**.

### Preview page (24 Dec 2026)

**Preview slider** draws the slider alone, from the screen, with changes that are not saved. **Preview page** shows the
buyer-site page that holds it, in a frame or a new tab, with the slider's newest **saved** version, published or not
(design v5 section 6). The window says so when the screen holds unsaved changes. The button needs `storefront.page.read`.

- **Which page.** `GET /:id/pages` answers every page that is not archived and holds the slider in its published
  version or its draft: `{ id, kind, key, title, version, blocked }`. `version` is what is drawn: `published` when that
  version shows the slider (module switched on), else `draft`. Order: pages with a preview, then published, then home,
  then by title. One page opens at once, several give a Page field, none says how to place the slider.
  `blocked` is `module-off` (switched off there) or `page-kind` (a system page the site draws only inside its own
  list, as in the page editor's Preview: FE-20261222-page-preview-system-pages).
- **The link** is the page editor's preview link (storefront.md, Page preview): one use, 15 minutes, only its hash
  kept, the same address `/page-preview?token=...` and the same headers. `storefront.page_previews` also keeps
  `slider_id` and `slider_version` (both or neither, a CHECK; a foreign key to that version). `POST /:id/page-preview
  { pageId }` answers `{ url, expiresAt, pageVersion, version }`; refusals `storefront.preview-not-available` 409 and
  `storefront.preview-unavailable` 503. When it is spent, the admin's session must still be live and hold both keys.
- **What is drawn.** Only this slider is drawn from its saved version; the page's other sliders follow the usual rules of
  a preview. A paused slider is drawn too. Slides follow the same rules as for buyers (times, links, offers, switches).
  `sliderNotes` says how it differs from what buyers get: `changes`, `draft`, `paused`, or `nothing` (no slide to show).
  A slider archived or taken off the page since then makes the link invalid.
- **At deploy:** the token is in the query of `/page-preview`. The load balancer, CDN and any other log in front of the
  buyer site must strip or mask that query. This is the address of the page editor's Preview, so one rule covers both.
  The migration and the API go out before the panels and the buyer site.

## A slide that follows an offer (1.5)

A slide's `when` can be `{ kind: 'offer', offer, showLine }`: the slide is on the site only while that offer runs,
and with `showLine` the site writes the offer line from the offer's own facts (never admin text). `offer` is one of
`{ kind: 'product-special', productId }`, `{ kind: 'promotion', id }` (a platform promotion) or
`{ kind: 'first-order' }`. Design v5 section 8; Mohammad's review of 23 Dec 2026.

- **Owners**: storefront owns the `SITE_OFFERS` registry (`contracts/site-offers.ts`), one source per kind; storefront
  never imports them. `promotions` registers `promotion` and `first-order`, `search` registers `product-special`
  (lowest live special of the product over pricing's `effectivePrices`, read in parts of 200; any part that fails
  makes the answer unavailable). A kind with no source, a source that throws or leaves a ref out: unavailable.
- **What can be followed**: a platform promotion of a one-line type (`CART_DISCOUNT`, `CO_FUNDED_CAMPAIGN`,
  `FLASH_SALE`, `CUSTOMER_GROUP`) that needs no code and is not a test one; a seller's own promotion never. The
  first-order discount. A product's special: the was price only by the was-price rule (same unit, regular above the
  special); "From" when several units are priced.
- **States** (`offerStateAt`, compared with the clock on every draw): unavailable → `unknown`; missing → `ended`; past
  its end → `ended` before any hold; `waiting` (a product with no special now: it comes back with the next one);
  `held` with `heldBy` (`paused`, `pending-approval`, `promotions-off`, `first-order-off`, `tax-ruling`, `budget-too-small`, `budget-used-up`, `outside-hours`); a future start
  → `scheduled`; else `live`. Site statuses `offer-waiting`, `offer-ended`, `offer-held` are added.
- **Publish and switch**: a draft with an offer slide publishes while the offer is held, waiting or scheduled; only a
  switched-on slide whose offer is missing (`offer-missing`) or over (`offer-ended`) blocks publish, at
  `slides[i].when.offer`. Turn-on refuses `storefront.slider-slide-offer` (409). No answer is never a guess
  (`access.unavailable`). A product-special slide with the line on must open that product (`offer-product`). An offer
  slide is never the fallback (refused in the document, hidden in the editor).
- **Australia**: the adviser topic `platform-discounts` is closed, so the first-order discount and platform-funded promotions are held
  with `tax-ruling`: such a slide stays hidden and the editor says why. Platform promotions created while the ruling
  is open are test ones, so they cannot be picked at all.
- **Public answer**: `PublicSlide.offer` holds the line only (amounts as decimal strings, `endsAt` ISO or null, the
  zone to write it in); never a name, an id or a code. The site checks it like the rest: an unclear line is dropped and
  the slide kept. A picture-only slide shows no line. The admin view carries `offers` by offer key, also with string
  amounts.
- **Caching**: the 15 s page memory keeps the offers' answers with the owners' facts; an unavailable answer is never
  kept, and the window is compared with the clock at each draw, so a kept answer never shows an offer past its end.
- **Scheduled specials**: pricing does not expose a special that starts later; such a product slide shows `waiting`
  until it starts (FE-20261223-storefront-slider-scheduled-special).
- **Admin**: the platform offer is picked from `GET promotions/admin/promotions` (needs `promotions.promotion.view`;
  the relay lets through only `owner=PLATFORM`, the four types and `limit`). Without the key the editor shows the
  chosen offer's name from the view.
- **Deploy order and rollback**: code that predates 1.5 cannot read a slide `when.kind` of `offer`; it refuses the
  document and hides the whole slider. Deploy API and site together, and before rolling back to an older release
  turn off or remove offer slides (no migration in this PR).

## The move of today's slides (1.4)

The worker job `storefront.move-slides-to-sliders` (at start, then hourly, per hosted Market; use case
`MoveStorefrontSlidesToSliders`, rule `system`) moves CMS › Slides into sliders once, in one unit. A row in
`storefront.slider_moves` (migration `20261223235000`) says the Market is done; every later run reads it and
writes nothing. Code: `domain/slide-move.ts` (pure mapping, spec checks it against what today's site showed),
`domain/home-slider.ts`, `application/slider/move-slides-flow.ts`, `application/slider/home-top.ts`.

- **One slider per position** of the old library that holds a live or waiting slide. `home.hero` becomes
  **Home top**; the others are named "… (from Slides)" and are not placed on any page (today's site drew only
  `home.hero`).
- **Published and draft**: approved and paused slides make the published version (a paused slide is switched
  off), waiting drafts the draft version above it. Ended slides are left out; the order is today's (`pinned`,
  saved order, start, id); at most 30 per slider. Autoplay is `desktop` when any placement had it.
- **Words and links**: a slide with a picture is `over`, without one `beside`; light text gives `dark`, else
  `soft`. Links become typed targets; the prepared searches become site pages, and a slide to `express` or
  `certified` (not live yet) is switched off.
- **The old top banner**: the home page's first banner, which stood in for the slider while no slide was live,
  becomes Home top's fallback slide and is switched off on the page. Its address becomes a typed target when an
  owner knows it, else the slide keeps its words without a button.
- **Home page**: Home top goes first into Top of the published home page as a new published version (system
  actor, the draft stays a draft), and into the draft with its layout revision raised. A Market whose home page
  has no published version gets it in the draft only. When Top is full (five modules) the stand-in banner gives
  its place to Home top. When the page still cannot take it (Top full without that banner, or the page's own
  checks refuse), the move still happens: Home top waits in the library as "Home top (not on the home page yet)"
  for an admin to place, and the job logs a warning (`notPlaced`); until then today's slides are not on the site.
  After the release, check that log line in every Market. A draft with no room keeps its own Top; a home page
  with no published version and no room in its draft takes the same path.
- **Older home versions** (made before the move: a restore, a scheduled publish or its return) get Home top first
  when they go back up, unless they already hold it (`homeTopForOldVersion`). A home schedule whose return falls
  after the move finds another version live (the move published one), so its return is skipped with the
  schedule's usual alert to the admin.
- **Kept for a rollback until 5.1**: the old tables, the public and admin slide routes and the BFF relay. The
  release before this one still reads them; the move only reads them. Before rolling back to a release without
  1.4, **pause Home top** (CMS › Sliders): that release draws today's slides again and would also draw Home top
  from the page. Do not run the migration's `down.sql` after a move: the next start would move again. The admin's Slides pages redirect to
  Sliders; the site no longer reads `storefront/slides`.
- **Not done**: a page without any slider module (a landing page, or a home before the move has run) still draws
  its first banner as a one-slide hero (`withHero` in `apps/web/src/storefront/home-source.ts`).

## Peek and Cards (2.1)

One document, three views. The admin switches the view in the Display tab; the keys of the other views stay
in the document and are ignored.

| View  | Site                                                         | Rules (`checkDisplayForView`, `missingForSliderPublish`)          |
| ----- | ------------------------------------------------------------ | ----------------------------------------------------------------- |
| Hero  | One full-width slide, dots/titles/counter, may move by itself | Live limit 8                                                       |
| Peek  | One large slide and the edge of the next, arrows only        | Height `low` or `medium`; `autoplay` must be `off`; live limit 8  |
| Cards | A row of `cardsPerView` cards of `cardShape`, arrows beside the title | `autoplay` must be `off`; a publish needs 3 slides besides the fallback (`slides: too-few`); live limit 12 |

- A wrong height or autoplay for the view is `not-for-view` at `display.height` / `display.autoplay`. The editor's
  `withView` turns autoplay off and a high Peek into medium, so the admin never meets it.
- **Title and See all** (Peek and Cards only): `display.title` is a plain text (claim check and blocked words as a
  slide text). `display.seeAll` takes the slide targets and is checked like them: a publish whose See all does
  not open is refused at `display.seeAll` with the link code; an unknown answer is `access.unavailable`. The
  admin view carries `seeAllLink`.
- **Public answer**: `display` without `title` and `seeAll`, plus `heading: { title, href } | null`. `href` is set
  only while the See all target is live; Hero always has `heading: null`. The site checks the title (≤60, plain)
  and the path again, forces autoplay off for Peek and Cards and keeps 8 (Hero, Peek) or 12 (Cards) slides.
- Stored versions from before 2.1 get `cardsPerView: 4, cardShape: square, title: null, seeAll: null`.
- **Rollback**: code from before 2.1 refuses a stored document with the new keys, so after a rollback a slider
  saved by 2.1 is not served until 2.1 is back (Hero sliders saved before 2.1 are unaffected).

**Other pages**: the `slider` module may be placed in category `bottom`, search `no-results`, product `below`,
seller `below-header` and cart `below-cart` (`domain/templates.ts`, `registry.json`, `module-renderers.ts`).

**Site** (`apps/web/src/slider`): Peek reuses the Hero markup (`.sld[data-view=peek]` inside `.slrow`); Cards is
`cards-slider.tsx` (`.slrow-track` of `.scard`). Both sit under `slider-heading.tsx` (h2 + See all, slides become
h3). Cards per view shrink with container queries: 3 under 760px, 2 under 560px, 1 under 300px, each with a part
of the next card in view.

**Shared scroll engine**: `scroll-row.ts` (`useScrollRow`, `edgesOf`, and the direction-aware `fromStart`,
`scrollAlong`, `isRtl`) drives Cards, Showcase rows, Swipe rows, the account Shelf and the Hero/Peek carousel, so
right-to-left pages scroll the right way everywhere.

## Convert to slider (2.3)

A Tiles row of a page (`tiles` with `view: row`) becomes a Cards slider that looks the same. Tiles › Grid
stays: it does not scroll.

- **API**: `POST storefront/admin/sliders` with `start: { kind: "tiles", tiles }`, where `tiles` is the module's
  config as the page draft holds it. It is checked by the page module's own rules (`parseModuleConfig('tiles')`,
  problems at `start.tiles…`), so whatever a page holds converts. Same key and audit as any create
  (`storefront.slider.created`, `start: tiles`). Shared body fixture: `test/fixtures/tiles-slider-create-body.json`.
- **Mapping** (`domain/tiles-slider.ts`): view `cards`, `cardsPerView: 6`, `cardShape: portrait` (tiles were
  4:5, six on a wide screen), autoplay off, no title or See all. One slide per tile in order: `beside`, the
  title as `headline`, the picture as is with `alt: null` (the tile drew it as decoration), tone `tint` →
  `soft`, `brand` → `brand`, no button.
- **Links**: each `href` is asked of its owner before the unit (`application/slider/address-target.ts`, shared
  with the 1.4 move). An outside link, or a page, store, brand or category that is gone, leaves the card
  without a target; the slide keeps its words. A library picture that is not of the Market is refused at
  `start.tiles.items[n].image.ref`.
- **Page editor**: More › Convert to slider on a Tiles row, for a holder of `storefront.slide.edit` where the
  slot takes a slider (and the page holds fewer than 6). The dialog makes the slider, then the shared
  `swap-module.ts` (also used by Convert to showcase) puts the slider module in the row's place and removes
  the row, carrying on from a failed step without a second slider. When cards lost their link it says how
  many and offers Open the slider; otherwise it opens it. Buyers see nothing until the slider and the page
  are both published; a Cards slider needs 3 cards to publish.
## Crop, the point that stays in view, the phone picture (2.2)

- **Crop** happens in the panel before the upload (`crop-dialog.tsx`, `slide-crop.ts`): the frame has the shape the
  library stores (8:3, or 4:5 for a phone picture), starts as large as the picture allows in its middle (what the
  library did alone before), moves by drag or arrow keys and shrinks with Frame size. Only the part is sent
  (`prepareImage(file, crop)`), so the library and the upload route are unchanged and keep only the cut picture.
  A part under 960 px wide is refused in the dialog, as the library would. To cut again, pick the file again
  (FE-20261223-storefront-slider-recrop).
- **Focus** (`picture.focus`): the admin drags a ring on the picture (or moves it with the arrow keys). The site
  draws every slide picture with `object-fit: cover`, so the frame's shape (height setting, phone, text beside)
  cuts it; `object-position` keeps the point in view (`--fx`/`--fy` on `.sld-pic`, and on `.scard-pic` for
  every Cards shape; a card always uses the wide picture, never the phone one). The language pictures share
  the main focus: their layout is the same.
- **Phone picture** (`picture.phone`): optional, uploaded as both sizes of one upload (`'same'`), so it has the
  tall 4:5 size; a save refuses one without it (`format`) or of another Market (`not-found`). On a phone
  (`max-width: 699.98px`) the site shows its tall size with its own focus (`--pfx`/`--pfy`). Without one, the
  phone shows the main picture (its own tall size when the upload had one, as moved slides may) around the main
  focus. A buyer whose language has its own picture gets no phone picture: its words are in the main language
  (FE-20261223-storefront-slider-language-phone-picture).
- Versions stored before 2.2 are read with the focus in the centre and no phone picture (`readStoredSlider`); the
  editor must send both keys. The public answer gives `image.focus` and `image.phone` (`{ ref, alt, focus }` with
  its paths). The phone picture is kept in `slider_images` like the others.
- The panel's relay lets a library picture through in its two small sizes only, `desktop-small` and
  `mobile-small` (the phone picture), for its own Market.
- The admin preview draws the focus and, on Phone, the phone picture. A ready-made picture is cut there as on the
  site, and has its important point too. Screens: `test/sliders-shots` (`#phone`,
  `crop`, `crop-phone`, `crop-small`, `panel-focus`).

## Translations, warnings and copy to another Market (4.2)

**Translations.** Each word of a published slider is a text of the languages module (Content › Translations),
under one prefix per slider: `page.s-<slider id>.<slide id>.<part>`, where the part is `label`, `headline`,
`text`, `button` or `alt` (the slide's own picture; a picture made for a language keeps its own description),
and the Peek or Cards section title as `page.s-<slider id>.title`.
Publish, a slide move (1.4) and archive append `storefront.slider-texts-changed.v1` (aggregate `slider`, the
new version) in the same unit; the subscriber `storefront.sync-slider-texts` (system rule) sends the
*published* version's words, and an archived slider sends none. A draft never reaches translators. A slider published before this version (by an admin, or by the 1.4 move) has no event yet, so
its words reach translators at its next publish (FE-20261223-storefront-slider-texts-first-sync). Words go
through `icuLiteral`. The site reads the Reviewed translations of the drawn sliders (published versions
only) with `textsOf`, in parallel with the owners' answers; a translation that is not plain or is longer than
twice the English limit, or a languages module that does not answer, shows the English. The site needs no
change for RTL: `apps/web` already uses logical start/end and an RTL-aware carousel (`use-carousel.ts`), so
the text side and the autoplay direction flip with `dir="rtl"`.

**Warnings** (`domain/slider-warnings.ts`, pure). From the published version, the switches, the owners'
answers, the offers' states (1.5) and the clock: `no-live-slide` (a published page shows the slider with
its module on, and no slide is live; never while an owner is unanswered), `link-broken` (a slide that is on
and not ended has a link that no longer opens), `ending-soon` (a live slide whose own end date is within
72 hours), `no-phone-picture` (Hero and Peek: a slide phones show has a picture, but no phone picture and no
tall size in its own upload; a ready-made picture has none either). The last one also counts a slide that
waits its turn (scheduled, between weekly hours, the fallback, an offer not yet on), so it neither comes late nor
rings every week; not one that is off, over or has a broken link, nor a Cards slider, whose cards draw the
wide picture on phones too. A draft or a paused slider has none. The editor shows them in a banner and the list counts them
("Needs attention"); both read them live on every request.

**The bell.** Job `storefront.check-slider-health` runs hourly (system rule): for each published slider whose
owners and offers all answered, it rings one `storefront.slider-alert.v1` per *new* kind of warning, only for
sliders shown on a published page. Migration `20261224010000_storefront_slider_health` adds
`storefront.slider_health` (one row per slider: the warning keys that rang, at most 61, an alert counter
and the check time; the app role may insert and update those three columns, never delete). A key that is no
longer a warning is dropped, so it rings again when it comes back; an ending-soon key holds the end time. The
write runs under the slider's lock and only if the published version did not change. Alert events use their
own aggregate (`slider-alert`, an id hashed from Market and slider), numbered by the counter, so they never
meet the slider's own versions in the outbox key. Notifications turns them into the admin notice
`admin.slider-alert` ({sliderId, alert}) for holders of `storefront.slide.edit`; the panel links to
`/content/sliders/<id>`. Admin alert kind `slider-alert` is appended at the END of `ADMIN_ALERT_KINDS`
(the first seven are urgent at launch); it is not urgent by default.

**Copy to another Market.** An admin panel serves one Market per host (ADR-0018), so the slider travels as
a file: the list's and editor's "Copy to another Market…" saves `<name>.slider.json`
(`{format: 'mondapac-slider', version: 1, name, document}`, the latest saved draft); "Create slider › From a
slider file" in the other Market's panel posts `start: {kind: 'file', document}`. The API checks the
document like any draft, gives every slide a new id, drops a library picture this Market does not have (and
a language picture it does not have), keeps the links (checked live in this Market) and audits
`storefront.slider.created` with `start: 'file'`. The admin BFF lets POST `storefront/admin/sliders` carry
the document body limit (60 KiB).

**Left for later**: an offer slide's offer ending soon, copying uploaded
pictures between Markets (see Deferred).

## Statistics (4.1)

- Counted by engagement (`docs/modules/engagement/notes.md`, "Slider PR 4.1"): per slide, UTC day
  and width class (phone or desktop), no buyer id, kept 13 months. Storefront answers which slides
  are on the site now through `StorefrontFacade.liveSlides` (`application/slider/live-slides.ts`):
  at most 6 sliders per ask, published and not paused, the slide switched on and shown now or the
  stand-in slide. Link checks are not asked there (no owner calls on a buyer beacon).
- Site: a slide (Hero, Peek) or card (Cards) carries `data-slide-id`; `HeroSlider` and `CardsSlider`
  count only with `track` (set by `home-sections.tsx` for a slider placed by a page module, never in
  the editor's preview).
- Admin: Performance tab of the editor and two list columns (Times shown, 7 days; Click rate, 7 days).

## Super list, Schedule, weekly times and Show on (3.1)

**Weekly** `when`: `{ kind: "weekly", days: [1-7] (Monday 1), from: "HH:MM", to: "HH:MM", startsAt, endsAt }`.
The hours are on the **Market's clock** (`MARKET_ZONES`), the same for every buyer, with the showcase rule
(`domain/showcase-recurrence.ts`): `to` before `from` runs past midnight, `24:00` is the end
of the day (00:00 in the panel's To field); `startsAt` and `endsAt` (instants, either
may be null) bound the weeks. Without a Market zone a weekly slide is `unknown` (hidden), never guessed.
Between its hours a weekly slide is `scheduled`; the room check counts the slot starts within 8 days of each edge.
Ending soon (4.2) also warns, while it shows, for a weekly slide whose last week ends within the same window.

**Show on** `show`: `device` is applied by the site with CSS only (`apps/web/src/slider/slider-by-device.tsx`
draws a slider with such slides twice, one copy for phones and one for wide screens, split at 700px; each copy is
a whole carousel). `categories` and `sellers` are applied by the API: `GET storefront/pages/:key?category=<slug>`
(category page: the category and its ancestors) or `?seller=<slug>` (store page). A slide limited to some places
is left out on every other page, including pages that pass no place; the page cache key holds the place only when
a drawn slider has such a slide. The public slide carries `device` (`all`, `phone`, `desktop`).

**Admin routes** (key `storefront.slide.read`), fixed paths before `/:id`:

| Route | Use case | What |
| --- | --- | --- |
| `GET list` | `storefront.list-slider-page` | views `all`, `live`, `needs-attention`, `draft`, `paused`; `q` (names and every slide word, ≤120); `kind`, `used`, `changes`; sorts `updated`, `name`, `live`, `next`; list paging contract |
| `GET counts` | `storefront.count-sliders` | `{ counts }` per view under the same search and filters |
| `GET export` | `storefront.export-sliders` | CSV or XLSX, `ids` (≤200) or the view; no `columns`: all of them |
| `GET schedule` | `storefront.view-slider-schedule` | published sliders over 30 days from the start of today in the Market zone: each slide's spans by its own times, and the gaps (only the fallback, or nothing) |

A row gains `onPage` and `nextChange` `{ at, starts, ends }` (the next start or end within 30 days). Saved filters:
list key `admin.storefront.sliders` (view key `slide.read`, share key `slide.edit`). The library is at most 100
sliders, so it is read once and cut in memory, like Showcases.

**Admin panel**: CMS › Sliders is a super list (`PagedSuperList`, ns `content.sliders.table`) with Schedule and
Create slider in the title row; `/content/sliders/schedule` draws the 30 days (bars on wide screens, the list of
starts and ends on phones, a weekly slide as one line). The slide panel offers When: Every week (weekday checkboxes,
From and To, optional first and last week) and Show on (All screens, Phones, Wide screens; category and store
pickers). No migration: the document is JSON in `slider_versions`.

Bulk Pause and Archive run the per-slider commands one after the other (Pause takes the live ones, Archive the
others) and name the refusals. `tooManyLive` builds each slide's on-spans once inside 8-day windows after each
edge and counts them in one sweep (30 weekly slides with their own windows: about 0.2 s, was about 23 s).

The Times shown and Click rate columns of 4.1 are list columns too (read once for the library).

**Not in 3.1**: the 90-day unchanged reminder and editing from the
Schedule (see Deferred).

## Notes for the later PRs

- **3.1** (super list): the two stats columns of 4.1 become sortable and exported there.
- A new warning goes at the END of `SLIDER_ALERTS` (the event enum and the notice params follow it), with its
  notice text, the editor banner line and the snapshot. `slider_health` keeps 61 keys: two kinds per slide at one
  time; a third needs a migration.

## Brand merges (Brands upgrade PR 2.2)

A slide that leads to a brand follows the brand when it is merged, and returns on Undo: `storefront.md`, "Brand references
follow a merge".

## Deferred (register: docs/future-enhancements)

- FE-20261223-storefront-slider-publish-with-page: publish or schedule a draft slider together with its page, as
  showcases do (design section 5). Not in 1.2: an empty draft cannot be published and only the editor of 1.3 can
  fill one.
- FE-20261223-storefront-slider-where-used: a list of the pages that hold a slider in its editor, and New slider in
  the page editor's picker.
- FE-20261223-storefront-slider-video: a video in a slide.
- FE-20261223-storefront-slider-ab-test: two versions of a slide compared on real buyers.
- FE-20261223-storefront-slider-buyer-groups: slides for a group of buyers.
- FE-20261223-storefront-slider-seller-ads: a slide place sellers buy.
- FE-20261223-storefront-slider-outside-links: a slide that opens another site.
- FE-20261223-storefront-claim-check-menus-old-slides: the same claim check for mega menus and today's slides.
- FE-20261223-storefront-slider-preview-site-look: the editor's preview in the site's own colours and fonts, with
  a check that a text on a picture can be read.
- FE-20261223-storefront-slider-stats-daily-chart: a daily chart on the Performance tab.
- FE-20261223-storefront-slider-live-slides-cache: a short cache of `liveSlides` for the 4.1 beacon.
- FE-20261223-storefront-slider-stats-sales-after-click: orders after a slide click (needs a privacy review).
- FE-20261223-storefront-mega-menu-picture-library: choose a picture uploaded earlier (no API lists them yet).
- FE-20261223-storefront-slider-seller-promotion: a slide that follows a seller's own promotion.
- FE-20261223-storefront-slider-admin-platform-promotions: an admin page for platform promotions, opened from the
  offer slide.
- FE-20261223-storefront-slider-scheduled-special: show a product special that starts later as scheduled.
- FE-20261223-storefront-slider-offer-on-picture: the offer line on a picture-only slide.
- FE-20261223-storefront-slider-recrop: cut an uploaded picture again without its file (the original would have
  to be kept).
- FE-20261223-storefront-slider-language-phone-picture: a phone picture for each language of a picture-only
  slide.
- FE-20261223-storefront-popup-phone-picture: the popup's tall picture on phones (the rest of
  FE-20261212-slider-mobile-picture, done here for sliders).
- FE-20261223-storefront-slider-copy-pictures: copy uploaded pictures with a slider file to another Market.
- FE-20261223-storefront-slider-offer-ending-soon: warn before the offer of an offer slide ends.
- FE-20261223-storefront-slider-texts-first-sync: send the words of sliders published before 4.2 once, without a
  publish.
- FE-20261223-storefront-slider-unchanged-reminder: remind about a slider on a page unchanged for 90 days (3.1).
- FE-20261223-storefront-slider-schedule-edit: change a slide's times from the Schedule page (3.1).
- FE-20261223-admin-alert-kinds-room: `ADMIN_ALERT_KINDS` joined is 393 of the 400 characters its setting
  allows; the next kind needs more room.
