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
| 2.x | Peek and Cards views, crop, convert                                        | later     |

Today's slides (`storefront.slides`) were moved into sliders by 1.4 (below); CMS › Slides is retired.

## The document

`{ view, display, fallbackSlideId, slides: [0-30] }`. Rules and limits: `domain/sliders.ts` (`SLIDER_LIMITS`,
also answered in `choices`). Every key is required (null where allowed) and an unknown key is refused.

| Part      | Shape                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------- |
| `view`    | `hero` (Peek and Cards come with 2.1)                                                               |
| `display` | `{ height: low, medium, high; indicator: dots, titles, counter; autoplay: off, desktop, everywhere; seconds: 5-10 }` |
| Slide     | `{ id, style, textSide, background, picture, label ≤40, headline ≤60, text ≤160, buttonLabel ≤24, target, when, sponsored }` |
| `style`   | `beside`, `over`, `picture-only`                                                                    |
| `background` | `plain`, `soft`, `brand`, `dark`: a role of Appearance, never a colour value                     |
| `picture` | `{ ref, alt ≤160 or null, languages: [≤10 { language, ref, alt }] }` or null                        |
| `target`  | `site-page` or `info-page` `{ key }`; `landing-page`, `category`, `product`, `seller`, `brand` `{ id }`; or null |
| `when`    | `{ kind: "always" }` or `{ kind: "dates", startsAt, endsAt }` (instants, one end may be null)       |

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
| `POST /:id/slides/:slideId/turn-off`              | `storefront.turn-slide-off`         | `pause`              |
| `POST /:id/slides/:slideId/turn-on`               | `storefront.turn-slide-on`          | `publish`            |

`start` is `{ kind: "empty" }` or `{ kind: "copy", sliderId }` (that slider's working copy). The shapes of the
list and the slider are in `application/slider/slider-views.ts` and in OpenAPI. In `slides` (by slide id) `on`
is the switch, `link` the target of the draft and `site` what the published copy does now.

Audit: `storefront.slider.created`, `.draft-saved`, `.submitted`, `.published`, `.restored`, `.renamed`,
`.paused`, `.resumed`, `.slide-switched`, `.archived`, with ids, versions, counts and the switch, never a text.

## The admin list and editor (1.3)

`apps/admin/src/content/sliders`, pages `/content/sliders` and `/content/sliders/:sliderId`, menu CMS › Sliders
(key `storefront.slide.read`). The list is a plain table; it becomes a super list in phase 3 (a Market has at
most 100 sliders). Texts are in `content.sliders` of `messages/en.json`.

- **One draft on the page.** The preview, the slide rows, the slide panel and the Display tab all edit the same
  draft; Save draft sends it whole with the `version` it was read at. The panel's Done only closes the panel.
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

Where a slider is used, and Preview page from its editor, are not built yet
(`FE-20261223-storefront-slider-where-used`). A slider's row on a page opens this editor with **Edit slides**.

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
  `held` with `heldBy` (`paused`, `pending-approval`, `promotions-off`, `first-order-off`, `tax-ruling`); a future start
  → `scheduled`; else `live`. Site statuses `offer-waiting`, `offer-ended`, `offer-held` are added.
- **Publish and switch**: a draft with an offer slide publishes while the offer is held, waiting or scheduled; only a
  switched-on slide whose offer is missing (`offer-missing`) or over (`offer-ended`) blocks publish, at
  `slides[i].when.offer`. Turn-on refuses `storefront.slider-slide-offer` (409). No answer is never a guess
  (`access.unavailable`). A product-special slide with the line on must open that product (`offer-product`). An offer
  slide is never the fallback (refused in the document, hidden in the editor).
- **Australia**: `gstRulingConfirmed` is false, so the first-order discount and platform-funded promotions are held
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
  for an admin to place, and the job logs a warning. A draft with no room keeps its own Top.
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

## Translations, warnings and copy to another Market (4.2)

**Translations.** Each word of a published slider is a text of the languages module (Content › Translations),
under one prefix per slider: `page.s-<slider id>.<slide id>.<part>`, where the part is `label`, `headline`,
`text`, `button` or `alt` (the slide's own picture; a picture made for a language keeps its own description).
Publish, a slide move (1.4) and archive append `storefront.slider-texts-changed.v1` (aggregate `slider`, the
new version) in the same unit; the subscriber `storefront.sync-slider-texts` (system rule) sends the
*published* version's words, and an archived slider sends none. A draft never reaches translators. Words go
through `icuLiteral`. The site reads the Reviewed translations of the drawn sliders (published versions
only) with `textsOf`, in parallel with the owners' answers; a translation that is not plain or is longer than
twice the English limit, or a languages module that does not answer, shows the English. The site needs no
change for RTL: `apps/web` already uses logical start/end and an RTL-aware carousel (`use-carousel.ts`), so
the text side and the autoplay direction flip with `dir="rtl"`.

**Warnings** (`domain/slider-warnings.ts`, pure). From the published version, the switches, the owners'
answers, the offers' states (1.5) and the clock: `no-live-slide` (a published page shows the slider with
its module on, and no slide is live; never while an owner is unanswered), `link-broken` (a slide that is on
and not ended has a link that no longer opens), `ending-soon` (a live slide whose own end date is within
72 hours). A draft or a paused slider has none. The editor shows them in a banner and the list counts them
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

**Left for later**: no phone picture warning (with 2.2), an offer slide's offer ending soon, copying uploaded
pictures between Markets (see Deferred).

## Notes for the later PRs

- **2.2**: add the "no phone picture" warning (FE-20261223-storefront-slider-no-phone-picture-warning): append
  its code at the END of `SLIDER_ALERTS` (the event enum and the notice params follow it), with its notice
  text, the editor banner line and the snapshot.

## Deferred (register: docs/future-enhancements)

- FE-20261223-storefront-slider-publish-with-page: publish or schedule a draft slider together with its page, as
  showcases do (design section 5). Not in 1.2: an empty draft cannot be published and only the editor of 1.3 can
  fill one.
- FE-20261223-storefront-slider-where-used: the pages that hold a slider and Preview page in its editor, and New
  slider in the page editor's picker.
- FE-20261223-storefront-slider-video: a video in a slide.
- FE-20261223-storefront-slider-ab-test: two versions of a slide compared on real buyers.
- FE-20261223-storefront-slider-buyer-groups: slides for a group of buyers.
- FE-20261223-storefront-slider-seller-ads: a slide place sellers buy.
- FE-20261223-storefront-slider-outside-links: a slide that opens another site.
- FE-20261223-storefront-claim-check-menus-old-slides: the same claim check for mega menus and today's slides.
- FE-20261223-storefront-slider-preview-site-look: the editor's preview in the site's own colours and fonts, with
  a check that a text on a picture can be read.
- FE-20261223-storefront-mega-menu-picture-library: choose a picture uploaded earlier (no API lists them yet).
- FE-20261223-storefront-slider-seller-promotion: a slide that follows a seller's own promotion.
- FE-20261223-storefront-slider-admin-platform-promotions: an admin page for platform promotions, opened from the
  offer slide.
- FE-20261223-storefront-slider-scheduled-special: show a product special that starts later as scheduled.
- FE-20261223-storefront-slider-offer-on-picture: the offer line on a picture-only slide.
- FE-20261223-storefront-slider-copy-pictures: copy uploaded pictures with a slider file to another Market.
- FE-20261223-storefront-slider-offer-ending-soon: warn before the offer of an offer slide ends.
- FE-20261223-storefront-slider-no-phone-picture-warning: the "no phone picture" warning (with PR 2.2).
