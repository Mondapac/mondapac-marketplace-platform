# blog: posts, taxonomy and the seller quota, package 1 (backend core)

Speed mode (CLAUDE.md): no G1/G2 or design document. The brief and plan sections 3, 4, 5, 6, 7 and 9
of the blog package 1 hand-off are the source (outside the repo). This note records the decisions the
code takes where the brief was silent and what the code does. Frontends are out of scope.

## What it is

A Market has posts of four kinds (`product`, `brand`, `event`, `news`) written by the platform team
or, when an admin turns the switch on for a seller, by that seller. A post is versioned. A body is a
closed list of blocks validated in the domain (no HTML anywhere; text fields reject markup). Buyers
read only the live version of a published post.

## Lifecycle

- Post `status`: `draft`, `in_review`, `changes_requested`, `approved`, `scheduled` while no version
  has been live; `published`, `unpublished` or `archived` after. Version `state` is separate:
  `draft`, `in_review`, `returned`, `approved`, `live`, `retired`. A live post keeps `live_version_id`
  while `draft_version_id` is the next version being edited or reviewed.
- Write, check (pure domain), submit, review (approve or request changes), publish (now, or schedule),
  edit a live post (a new draft version from the live one), pause (at once, no review), resume,
  rename slug, archive, feature (one per Market).
- A reviewer's edit of a version in review is a new `in_review` version flagged `edited_by_reviewer`.
- Separation of duties: the approver must not be any writer of the version or its submitter. The
  writers are everyone who wrote its text in the current round: the version's writer, and back
  through reviewer edits and through drafts another writer replaced, up to the last version that
  carries a decision or was live. Only the writer of an open draft edits it in place; anyone
  else's edit retires that draft and starts a new draft version of their own, so no name is lost. Self-approval is
  allowed only where Market config `blog.selfApprovalWithStepUp` is true (AU true, ZZ false), after a
  fresh step-up (`blog.post.self-approve`, consumed inside the approve unit), and is audited
  (`selfApproved`, `stepUpVerifiedAt`).
- Approve and publish are separate keys. Publish is a protected platform key. Archive, resume, rename,
  feature and schedule use the publish key; pause uses the pause key.
- Live event status (cancel, postpone, new time) changes at once on the live version, without review,
  and is audited. It uses the edit key (a seller's own post: the seller key). The database allows only
  that column to change on a version that left draft. Because the status message goes live with no
  review, it is checked first: no outside link and no certification claim (the certification check
  must answer, else the change is refused).
- The checks read the event's venue name and address as well as the other texts readers see.
- Slugs: lower-case words, 3 to 80 characters, reserved words refused. An old slug of a renamed post is
  a redirect and is never another post's (trigger). Public by-slug answers `{kind:'post'}` or
  `{kind:'redirect', slug}` (HTTP 200), 410 `blog.gone` when the post was live and is now unpublished
  or archived, else 404 `blog.not-found`.
- Copy to Market: a package is prepared in the source Market (`GET .../copy-package`) and created in
  the target Market with `POST` and `copied: true`; the result is a new draft. Only plain writing
  travels (paragraph, heading, list, quote, tip); cards, images, links, category, tags and cover
  stay behind and the package says what was left. An event keeps its details, status back to
  scheduled.
- Duplicate (blog upgrade PR 5.1, `POST .../:post/duplicate`, key `blog.post.edit`, audited
  `blog.post.duplicate` with the source post id and version number): a new platform draft in the
  same Market from the post's newest version (its open version, else the live one), with
  everything: blocks with their cards and images, links, category, tags, cover, SEO and the event
  details (status back to scheduled, as on every new draft). Slug `<slug>-copy`, then `-copy-2` and
  on; the title stays; the caller is the writer; not featured, scheduled or published. The source is
  only read, never changed. References are checked again (a gone picture, category or tag is
  `validation.failed`). A seller's post is refused (`blog.seller-owned`); the Copy to Market package
  is not used because it leaves cards, images and links behind. The posts list row menu offers
  Duplicate (row action `duplicate`: platform posts with a version, for the edit key); after the
  copy the panel opens it in the editor.
- Duplicate in the editor (PR 3.3): a small More menu (⋯) after Send for review holds Duplicate
  (on a phone, with Run checks); it saves unsaved text first, calls the same route and opens the
  copy.
- Scheduled publish: the job `blog.publish-due` (every minute, on the existing worker) publishes due
  posts, one unit per post, batches of 50, paging on (`scheduled_at`, `id`) so skipped posts never
  block later ones (at most 20 batches per run). A repeat or parallel run finds nothing: idempotent.
  The publisher of record is `posts.scheduled_by`, the admin who set the schedule.
- Featuring two posts at the same time leaves one featured; the other gets 409 `conflict.stale`.

## Seller posts

- `sellers.seller_admin_settings.blog_enabled` (default false, with `blog_enabled_by` and
  `blog_enabled_at`) is set by a Platform Administrator (`PUT /sellers/admin/:sellerId/blog-access`,
  key `sellers.blog-access.edit`, audited `sellers.blog-access.change`). It may ask to unpublish the
  seller's live posts; the blog handler `blog.pause-seller-posts` pauses them only when the event
  carries `unpublishLive` and the switch is still off when it runs. Whenever the switch is still off
  when the event is handled, the seller's scheduled posts lose their schedule (audited as
  `blog.post.schedule` with cause `seller-switch-off`; the version stays approved).
- `blog.seller-post.edit` is a seller-scope key that is effective only when the switch is on (checked
  in every seller use case through the sellers facade `blogAccessOf`). With the switch off all seller
  routes, reads included, answer `blog.access-off`, and admin approve, publish, schedule and resume
  of that seller's posts are refused. A seller's view of a post carries no account ids (no
  `people`, no `createdBy` in the version history).
- Quota: Market config `blog.sellerPostsPerMonth` (AU 4), counted in the Market time zone as
  "YYYY-MM", consumed once at a post's first submit by an atomic conditional update, never refunded.
  Seller posts link only product, seller and brand targets, and a product link must be one the
  seller sells.

## Tables (schema `blog`)

`posts`, `post_versions`, `post_events`, `post_links` (target types product, seller, brand, category,
page; at most 30), `categories` with `category_names` (per locale), `tags`, `post_tags` (versioned
with the version), `redirects`, `seller_quotas`, plus `outbox` and `inbox`. The CHECKs, the partial
unique indexes (one live and one open version per post, one featured post per Market), the triggers
(version lifecycle, frozen content, children only on a draft with the parent read `FOR SHARE`, event
details only for event posts, slug against redirect under a transaction lock), the partial indexes
(due queue on `scheduled_at, id`, versions by category) and the column grants are hand-written in
the migration. `posts.scheduled_by` is set exactly with `scheduled_at` (CHECK). The post pointers
to versions are deferrable composite keys.

## Media library

Added with the admin blog editor (blog media upload). `blog.media` (one row per picture: uploader
account id, size of the `large` rendition, uploaded byte count, `created_at`) and
`blog.media_renditions` (`large` fits 1600x1600, `thumb` fits 400x400, JPEG only, never enlarged;
`object_key` is `blog-media/<id>/<size>` by CHECK, with its SHA-256) are insert-only (grants SELECT,
INSERT). Migration `20261116130000_blog_media`. No alt text is stored: alt belongs to the post
(`coverAlt`, an image block's `alt`), where the checks and the content filter already read it.

- Upload (`blog.media.edit`, admin only): JSON `{ data }`, standard base64, at most 4 MiB decoded,
  longest side at least 400 px. The shared `platform/images` pipeline decides the type by content
  (JPEG, PNG, WebP), bounds the decode, drops every metadata block and writes new JPEGs; the upload is
  never stored. Files first, then the row and the audit row (`blog.media.upload`) in one unit; when the
  row cannot be written the files are removed. A busy pipeline answers 503 `blog.unavailable` with
  `Retry-After`. Rate: the platform's per-origin limiter (`default` class) and the pipeline's bounded
  queue, as for the storefront slide images; no malware scan (the picture is re-encoded, as catalog's
  photos are). The API reads the large body only for `POST /blog/admin/media` with an admin session
  cookie and the CSRF header (`configure-app.ts`).
- List and read (`blog.post.read`): newest first, 40 a page; one rendition as `image/jpeg` with
  `Cache-Control: private, no-store`, `nosniff` and `Content-Security-Policy: sandbox`. The object key
  comes from the row and the bytes must match the stored hash.
- References: on create, draft save and reviewer edit, `coverImageId` and every image block's
  `imageId` must be a picture of the post's own Market (`validation.failed`, `content.coverImageId` or
  `content.body[i].imageId`, code `not-found`), for platform and seller posts alike. A version stored
  earlier with an id that is in no library still loads and shows; the automatic checks (submit,
  approve, run-checks) stop it with `image-not-found` at the path, and with `images-unverifiable` when
  the library cannot be read (fail closed).
- Public read (blog upgrade PR 4.1): `GET blog/public-images/:market/:media/:size` (`large` or
  `thumb`), use case `blog.view-public-image`, rule `anonymous`, no session read or written, Market
  from the path (`MarketFromPath`, as catalog's product photos: an `<img>` sends no header), in the
  `public-media` rate-limit class. A rendition is served only while `BlogRepository.imageShown` is
  true: the picture is `cover_image_id` or the `imageId` of an image block (jsonb containment on
  `body`, so an id inside text never counts) of the live version of a `published` post of the
  Market. A draft, a version in review, an approved but unpublished version, a newer draft of a
  live post, a paused or archived post, another Market, a malformed id, an unknown size and an
  unknown id all answer the same `404 blog.media-not-found`; a store fault or a hash mismatch is
  `503 blog.unavailable`. The bytes are the server's JPEG with `nosniff`, a sandboxing CSP and
  `Cross-Origin-Resource-Policy: cross-origin`. Only a served picture is cacheable:
  `Cache-Control: public, max-age=300, s-maxage=300`, never `immutable` (the same five minutes as
  product photos, so a picture of a post taken off leaves buyers' screens quickly; the design
  proposed up to one hour, Hassan to confirm). Refusals keep `no-store`.
- Left for PR 1.1 (category cover): once categories have a cover and a `shown` flag, `imageShown`
  must also be true for the cover of a shown category (with the parent rule), in both the Prisma
  repository and the in-memory one, with a db-spec case. Until then a category picture is never
  public.
- Not built: a seller upload route, and the removal of unused pictures (a sweep would add DELETE
  with its own migration).

## Permissions

`blog.post.read` (also in the Viewer seed, version 20), `blog.post.edit`, `blog.post.review`,
`blog.post.publish` (protected), `blog.post.pause`, `blog.taxonomy.edit`, `blog.media.edit` (not in
any default role, like the other edit keys), `blog.seller-post.edit` (seller scope),
`sellers.blog-access.edit` (Platform Administrator).

## HTTP

Admin `blog/admin/posts` (list, create, view, draft, reviewer-edit, submit, checks, draft-checks, approve,
request-changes, publish, schedule put and delete, pause, resume, archive, slug, featured,
event-status, copy-package, duplicate), `blog/admin/taxonomy` and `blog/admin/media` (list, upload,
`:media/:size`); seller `blog/seller` (taxonomy, posts list,
create, view, draft, submit, archive, event-status); public `blog` (posts with market, kind,
category and paging, `posts/:slug`, `events/upcoming`, `taxonomy`) and
`blog/public-images/:market/:media/:size`.

## Known gaps

- Notifications: there is no per-account notification seam, so the submit, decision and publish
  events are emitted to the outbox with no consumer.
- Brand, category and page link targets are not verified against their modules (image ids are
  checked against the media library, see above).
- Out of scope: the new-seller-form flag, preview links, withdraw from review. A seller's "delete" is
  archive.
- The version cap is 100 per post (a CHECK); raising it needs a migration.

## Admin editor blocks (blocks v2, PR 3.2)

- Every block has a bar: drag handle (mouse, touch, keyboard), type (a text block's type can be
  changed and keeps its text), Duplicate, a More menu with Move up and Move down, and Delete.
  Alt+Up and Alt+Down move the block the focus is in.
- "+ Add block" sits before the first block, between every two blocks and at the end; typing "/"
  in an empty paragraph opens the block types as a listbox (Esc keeps the text).
- Delete shows "Block deleted · Undo" and moves the focus to the block before.
- Product cards use the shared `ProductPickerField` (up to 12, ordered); the seller card uses
  `StorePickerField` (one). A card block with nothing picked is not saved. The API still refuses
  another seller's products in a seller's post (checks `product-not-own`).

## Draft save, autosave, Links and History (PR 3.3)

- Every draft save (admin and seller) sends `baseRowVersion`, the post's `rowVersion` from the
  detail it read. Any change of the post since (a save from another tab or person, a submit, a
  decision, a feature or schedule change) raises the row version, and the save is refused with
  409 `conflict.stale`; nothing is written and the row version stays. `newDraft: true` keeps the
  sender's text as a new draft version even where it would be saved in place ("Keep mine as a new
  draft"). Saving in place now stores the card blocks' products and seller as links too, as a new
  version always did, so "From the blog" (PR 4.6) sees them however the draft was saved.
- Audit: a manual save and a new draft are always audited (`blog.post.save-draft`). An autosave
  (`autosave: true`) is audited only when it starts an editing session: the version was not saved
  in place since it was made, or its last save is more than 30 minutes old (`AUTOSAVE_SESSION_GAP`).
  Only the draft's own writer saves in place, so the first row of a session names them.
- `GET blog/admin/posts/:post/draft-checks` (`blog.draft-checks`, needs `blog.post.edit`): the same
  findings as the reviewer's `checks` route, for the editor's live "Before review" list; a platform
  post only (403 `blog.seller-owned`).
- The post detail answers `rowVersion`; its version list (admin view) adds `decidedBy` and
  `decisionNote` for the History tab.
- Editor: the writer's own open draft saves by itself 10 seconds after typing stops; every other
  post keeps the save bar. The top bar shows Saving…, Saved (refreshed once a minute; screen readers
  hear "Saved"), Not saved · Try again, Offline · Saved in this browser (saved again on the
  browser's `online` event), Changed in another tab or by someone else (autosave stops; Reload
  their version, Keep mine as a new draft) and Fix N fields to save. While text is unsaved, a copy
  waits in `localStorage` (`mondapac.blog.draft.<postId>`); on open, a copy newer than the server's
  version and different from it is offered back (Restore, Discard). It is dropped on a save.
- Links tab: products, brands (`catalog.brand.read`), sellers and categories of the buyer site with
  the shared pickers, at most 30 links with the cards'. Page links are kept as they are; picking
  them waits for FE-20261223-blog-links-tab-page-links (the blog API takes a UUID, the page picker
  gives `kind:key`).
- History tab: the shared revision cards, one per version, with the reviewer's decision and note.
- Word count and reading time follow the API's `readingMinutes` (200 words a minute).

## Saved filters (super list phase 4, PR10)

The admin Blog posts list (`admin.blog.posts`, key `blog.post.read`) has saved filters through
`lists` (`application/saved-filters/list-definitions.ts`); the older `status`-as-view is not a
saved key. Sharing one needs the new unprotected key `blog.saved-filter.share`; no role is seeded
with it. See docs/modules/lists/notes.md.
