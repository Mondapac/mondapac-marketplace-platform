# CMS › Sliders: the slider documents (phase 1, PR 1.1, API)

A library of sliders for the buyer site, placed on pages by a page module. Design:
`design/storefront/slider/slider-carousel-fa.html` v5 (john, 23 Dec 2026). This page is the contract the
later PRs build on:

| PR  | What                                                                       | State     |
| --- | -------------------------------------------------------------------------- | --------- |
| 1.1 | Tables, slider document, draft, submit, publish, versions, pause, switches | this page |
| 1.2 | `slider` page module, placements, public read, drawing on the site         | later     |
| 1.3 | Admin list and editor                                                      | later     |
| 1.4 | Move today's slides into sliders                                           | later     |
| 1.5 | A slide that follows an offer                                              | later     |
| 2.x | Peek and Cards views, crop, convert                                        | later     |

Until 1.2 nothing here reaches a buyer; today's slides (`storefront.slides`) work as before.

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

- A slide's `id` is a UUID the editor makes once and keeps in every version: the switch, and later the
  statistics, are kept by it. Never give one slide's id to another. A copied slider gets new ids.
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
  same). Its versions are kept.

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

## Notes for the later PRs

- **1.2**: the placements table (`slider_placements`) points at `(market_id, id)` of `sliders` and is written
  with the page's version. Archiving must then also refuse a slider that a page holds. The public read uses
  `slideStatuses` with the same facts and may keep an answer at most 60 seconds; `row_version` can be part of
  the cache key, so a pause or a switch acts at once.
- **1.3**: add every route to `apps/admin/src/server/bff.ts`, with a larger body limit for the draft PUT (the
  default is 16 KiB, a document may be 64 KiB). The list becomes a super list in phase 3; a Market has at most
  100 sliders. Warn from 450 versions.
- **1.4**: a paused slide becomes a switched-off slide, and its text position becomes `textSide`. A category
  link is live by catalog's menu rule (`inMenu`), which is stricter than the tree check of today's slides. The
  prepared searches `express` and `certified` map to site pages that are not live yet, so a slider
  cannot be published while such a slide is on.
- **4.2**: `slider_health` (warnings kept by a job) is not created here.

- **1.2** also: `targetPageFacts` reads every page of the Market when a slide links to a landing page. Add a
  narrow read by page ids before buyers' requests use it.

## Deferred (register: docs/future-enhancements)

- FE-20261223-storefront-slider-video: a video in a slide.
- FE-20261223-storefront-slider-ab-test: two versions of a slide compared on real buyers.
- FE-20261223-storefront-slider-buyer-groups: slides for a group of buyers.
- FE-20261223-storefront-slider-seller-ads: a slide place sellers buy.
- FE-20261223-storefront-slider-outside-links: a slide that opens another site.
- FE-20261223-storefront-claim-check-menus-old-slides: the same claim check for mega menus and today's slides.
