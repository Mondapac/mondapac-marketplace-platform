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
  `validation.failed`). A merged category is copied as its target and an archived one is left out
  (no category; the copy is a draft the writer files again). A seller's post is refused (`blog.seller-owned`); the Copy to Market package
  is not used because it leaves cards, images and links behind. The posts list row menu offers
  Duplicate (row action `duplicate`: platform posts with a version, for the edit key); after the
  copy the panel opens it in the editor.
  Two parallel duplicates of one post may both find `-copy` free: the unique key (market, slug)
  lets one in and the other answers 409 `blog.slug-taken` (the repository turns the unique
  violation into that answer; a try again takes `-copy-2`). Create works the same way.
- Duplicate and PR 1.1 (to decide there): once categories can be archived or merged, a copy of a
  post whose category is archived or merged follows the post-save rule of 1.1. Recommendation:
  a merged category becomes its merge target (the successor pointer), and an archived one is kept
  on the draft with the editor's warning, so a copy never fails because of its category.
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
page; at most 30), `categories` with `category_names` (per locale) and `category_redirects` (see
"Category tree"), `tags`, `post_tags` (versioned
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
  true. The picture must first have a row in the library (looked up by its key, so an unknown id
  never reaches the body search); then it is the cover of a category on the site (active, shown,
  and a subcategory's parent active and shown: PR 4.2), or `cover_image_id` or the `imageId` of an
  image block (jsonb containment on `body`, so an id inside text never counts) of the live version
  of a `published` post of the Market. A draft, a version in review, an approved but unpublished
  version, a newer draft of a live post, a paused or archived post, a hidden, merged or archived
  category (or one under a hidden parent), another Market, a malformed id, an unknown size and an
  unknown id all answer the same `404 blog.media-not-found`; a store fault or a hash mismatch is
  `503 blog.unavailable`. The bytes are the server's JPEG with `nosniff`, a sandboxing CSP and
  `Cross-Origin-Resource-Policy: cross-origin`. Only a served picture is cacheable:
  `Cache-Control: public, max-age=300, s-maxage=300`, never `immutable` (the same five minutes as
  product photos, so a picture of a post taken off leaves buyers' screens quickly; the design
  proposed up to one hour, Hassan to confirm). Refusals keep `no-store`.
- A picture taken off the site (post paused, category hidden) can still show for about ten
  minutes: the shared cache and the browser keep a served picture up to `max-age=300` each.
- The body search has no GIN index; a picture reference table written at publish, or a GIN index
  on `post_versions.body`, is registered for when there are a few thousand live posts or the route
  is measured slow (`FE-20261223-blog-public-image-index`, Mojtaba decides).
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
create, view, draft, submit, archive, event-status); public `blog` (posts with kind, category,
tag, paging and locale, `posts/:slug`, `events/upcoming`, `taxonomy`, `categories/:slug`,
`tags/:slug`; see "Public reads") and `blog/public-images/:market/:media/:size`.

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
- Delete asks first (`docs/design/delete-confirmation.md`), then shows "Block deleted · Undo" and moves the focus to the block before.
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

## Category tree (blog upgrade PR 1.1, 23 Dec 2026)

Spec: /mnt/project-files/design/admin/blog-upgrade/blog-upgrade-fa.html v2 (sections 4, 9 and 13,
outside the repo); john chose two levels (Q1, 23 Dec). Migration `20261224010000_blog_category_tree`.
PRs 1.2 (tags), 1.3 (posts list filters) and 2.1 (categories page) build on what follows.

Data (`blog.categories`, `blog.category_names`, `blog.category_redirects`):
- `parent_id`: two levels. Trigger `categories_tree` under one transaction lock per Market: an
  active subcategory's parent is an active top-level category; a category with an active
  subcategory is active and top-level; a merge target is active and nothing is merged into the
  merged category (one step). Active = `merged_into_id` and `archived_at` both null.
- Every category write (create, edit, show, reorder, merge, Undo merge, archive, restore, delete)
  first takes that same lock, before it reads: named statement `blog.lock-categories` (advisory
  class 1711, `hashtext` of Market, tenant and `blog-categories`; the trigger uses the same key).
  So a write never acts on a stale read (a Shown switch cannot clear a merge committed meanwhile)
  and the trigger's `restrict_violation` is not reached from the application. Show, move, merge,
  archive and their undo write only their own columns (`patchCategory`); the edit form never
  writes the merge or archive state.
- `shown` (default true), `cover_image_id` (a picture of `blog.media`, same Market),
  `merged_into_id` with `merged_at`, `archived_at`; never merged and archived at once (CHECK).
- `category_names` gains `description` (300), `seo_title` (70) and `seo_description` (160) per
  locale, one line, no markup (CHECKs as the name). Names and texts are written together.
- The slug may change. The old one goes to `category_redirects` (pointing at the category); a slug
  is a category's or an old slug, never both (two triggers, lock per Market and slug, as posts).
  A category that takes back its own old slug deletes that redirect first. A redirect always reaches
  the final category: it points at its category, and a merged category is read through its
  successor (one step), so a later merge needs no rewrite of the redirects and Undo merge keeps them.
- Versions are never rewritten. A locked version keeps its category id and is read through the
  successor pointer; an open draft saved with a merged category is stored with the target
  (`checkReferences`); a draft saved with an archived category is refused (`content.categoryId`,
  `archived`).
- The admin editor's Category field offers active categories only; the post's saved category stays
  a choice when merged or archived since, marked "(merged)" or "(archived, choose another)".

Domain rules (`domain/taxonomy-tree.ts`), the one place the site, sitemap, breadcrumb and pickers read:
- `shownOnSite(c)`: active, `shown`, and for a subcategory its parent active and shown. Hiding a
  parent takes its subcategories off the site without changing their switch (`hiddenByParent`).
- `finalCategoryId(id)`: the merge target of a merged category, else itself.
- Counts: the set of a category is itself plus every category merged into it (a merged category
  counts only its own). `live` = distinct published posts whose live version is in the set;
  `all` = distinct posts (archived posts left out) whose live or open version is in the set;
  `liveWithSubcategories` and `allWithSubcategories` add the sets of the active subcategories.
  Read from each post's two version pointers, never from all versions.
- `deletable`: no version (retired ones included) names it, no category has it as parent, none is
  merged into it. Delete removes its names and old slugs.

Admin API (`blog/admin/taxonomy`, key `blog.post.read` to read, `blog.taxonomy.edit` to change;
every change audited, ids only):
- `GET` answers `{ categories, tags, locales }`. Each category: `{ id, slug, position, parentId,
  names: {locale: name}, texts: {locale: {description, seoTitle, seoDescription}}, coverImageId,
  shown, shownOnSite, hiddenByParent, state: active|merged|archived, mergedIntoId, mergedAt,
  archivedAt, deletable, counts: {live, all, liveWithSubcategories, allWithSubcategories} }`,
  every category of the Market, ordered by position then slug (the panel builds the tree).
  The seller route `blog/seller/taxonomy` answers the active categories only:
  `{ id, slug, position, parentId, names }`.
- `POST categories` `{ slug, names, texts?, parentId?, position?, shown?, coverImageId? }`:
  position defaults to the end of its level. 409 `blog.category-slug-taken` (also another
  category's old slug), 409 `blog.category-depth`.
- `PUT categories/:id` `{ names, slug?, texts?, parentId?, position?, shown?, coverImageId? }`:
  `names` is the whole list; `texts` absent keeps the stored texts; `parentId` absent keeps the
  parent, null moves to the top level (end of that level). A new slug keeps the old one as a
  redirect. 409 `blog.category-not-active` for a merged or archived category.
- `PUT categories/:id/shown` `{ shown }`: the row switch, saved at once (Undo = the same call back).
- `POST categories/reorder` `{ parentId: id|null, ids: [id] }`: the whole new order of the active
  categories of that level; an id from another level moves there. 409 `conflict.stale` when an
  active category of that level is missing from `ids`. Answers `{ categories }` (all views).
- `POST categories/merge` `{ targetId, sourceIds: [id] }` (1 to 50): sources and target active;
  the target is not a subcategory of a source; a source's active subcategories move under the
  target (409 `blog.category-depth` when the target is itself a subcategory). Earlier merges into a
  source point at the target. Answers the target view. (The spec's `POST categories/:id/merge` was
  made one route for several sources, like `POST tags/merge` of PR 1.2.)
- `POST categories/:id/unmerge`: answers `{ category, draftsSavedSinceMerge, movedToTopLevel }`;
  `draftsSavedSinceMerge` counts open drafts in the target saved since the merge (it may include
  drafts that were there before). The category returns under its parent when that one is still an
  active top-level category, else at the top level.
- `POST categories/:id/archive`: 409 `blog.category-has-subcategories` while it has active
  subcategories. `POST categories/:id/restore`: answers `{ category, movedToTopLevel }`.
- `DELETE categories/:id`: 409 `blog.category-in-use` (a version or a merge) or
  `blog.category-has-subcategories`.
- Names and page texts are plain text and pass the Market's blocked words (`blocked-term` at the
  field path, e.g. `texts.en-AU.seoDescription`).
- Audit actions: `blog.category.save` (+ `slugChanged`, `parentChanged`), `.show`, `.move`
  (`parentId`, `position`), `.merge` and `.unmerge` (`mergedIntoId`), `.archive` (`archived`),
  `.delete`.

Future (spec section 13, register `docs/future-enhancements/items/FE-20261223-blog-*.json`):
seller panel blog pages (`blog-seller-panel`), content calendar (`blog-content-calendar`),
personal author notifications, which need a per-account notification contract
(`blog-author-notifications`), bulk retag of live posts, each a new version through review
(`blog-bulk-retag`), AI assist after AI is switched on (`blog-ai-assist`), read and card-click
stats (`blog-read-stats`), related posts (`blog-related-posts`), a sweep of unused library pictures
(`blog-media-sweep`), indexable tag pages (`blog-tag-pages-index`) and scheduled unpublish
(`blog-scheduled-unpublish`).

## Tags (blog upgrade PR 1.2, 23 Dec 2026)

Spec: the same design file, sections 5 and 9; john let any writer create a tag inline, warned
about a similar name first (Q2, 23 Dec). Migration `20261224020000_blog_tags`. PR 2.2 (Tags super
list page) and 4.2 (public reads) build on what follows.

Data (`blog.tags`, `blog.tag_names`, `blog.tag_redirects`):
- `tags.name` and `tags.description` (300, one line, no markup) are the Market's default language;
  `tag_names` holds the other languages (`name` 40, `description` 300). Names are written together.
- `hidden` (default false): left out of the editor's matches, the seller taxonomy and (PR 4.2) the
  site; a post that has it keeps it.
- `merged_into_id` with `merged_at`: one step, into an active tag. Trigger `tags_guard_merge` under
  the Market's tags lock refuses a merge into a merged tag and a target merged while others point
  at it. Every tag write (create, inline create, rename, hide, merge, Undo merge, delete) first
  takes that same lock, before it reads: named statement `blog.lock-tags` (advisory class 1712,
  `hashtext` of Market, tenant and `blog-tags`; the trigger uses the same key), so two merges never
  wait on each other's rows (no deadlock) and none acts on a stale read.
- The slug may change; the old one goes to `tag_redirects`; a slug is a tag's or an old slug, never
  both (two triggers, lock per Market and slug). A tag that takes back its own old slug deletes
  that redirect first. A redirect reaches the final tag through the successor pointer.
- Versions are never rewritten. A draft saved with a merged tag is stored with the target, a tag
  then held twice kept once (`checkReferences`).

Rules (`domain/tags.ts`):
- Counts over the merge set (the tag plus every tag merged into it), distinct posts: `live` =
  published posts whose live version has one; `all` = posts (archived left out) whose live or open
  version has one. `lastUsedAt` = latest change of such a version. A merged tag counts only itself.
- `notOnAnyPost`: no live or open version has it. `deletable` (separate): no version, retired ones
  included, names it, and nothing is merged into it.
- Similar names: same letters and digits (plural "s" dropped), or one name inside the other (both
  at least 3). Spelling only (future: `blog-tag-similar-meaning`). Stems are taken once per read.
  A hidden tag is never offered as similar.
- Inline create derives the slug from the Latin letters and digits of the name; a name with none
  (Persian, Arabic) is refused for now (future: `blog-tag-non-latin-slug`).

Admin API (`blog/admin/taxonomy/tags`; read `blog.post.read`, change `blog.taxonomy.edit`, inline
create `blog.post.edit`; every change audited, ids only; answers `Cache-Control: no-store`):
- `GET` (query `q`, `filter` = unused|deletable|missing-translation|merged|hidden, `sort` =
  name|posts|last-used, `direction`, `page`, `pageSize` 1-100, default 25): `{ items, chips, total,
  page, pageSize, hasMore, locales }`. Item: `{ id, slug, name, names, descriptions, hidden, state:
  active|merged, mergedIntoId, mergedAt, counts: {live, all}, lastUsedAt, notOnAnyPost, deletable,
  missingLocales, similarTo }`. Merged tags show only under the `merged` chip.
- `GET export` (`format` csv|xlsx, `ids` up to 200 or the list's query): columns Tag ID, Name, Slug,
  Posts on site, Posts, Languages, Missing languages, Hidden, Merged into (ID), Can be deleted,
  Last used (UTC). `GET :id` one item.
- `GET pick` (`q`, `ids` = the post's tags, up to 10), the editor's picker: `{ matches (8, active,
  shown, not picked), exact (a merged one answers its target), similar (3, only when no exact),
  picked, exactMergedFrom }`; each `{ id, slug, name, hidden, mergedIntoId, posts }`. A merged
  name typed answers its target in `exact` and the merged tag's name in `exactMergedFrom` (the
  editor shows the row "Lamb (merged from Mutton)"); a hidden exact tag comes back with `hidden`
  and the editor says it is hidden instead of offering it. Counts are read only for the tags of
  the answer (`tagUses` with `only`), never for every post.
- `GET similar` (`name`, `except`): up to 5 similar active tags. `GET merge-preview` (`targetId`,
  `sourceIds`): the distinct counts after the merge and the overlap.
- `POST` `{ name }` or `{ names, slug?, descriptions? }`, audit source `tags-page`.
  `POST inline` `{ name }` only, any writer, audit source `editor`. 409 `blog.tag-slug-taken`.
- `PUT :id` `{ names?, slug?, descriptions? }`: a new slug keeps the old one as a redirect. 409
  `blog.tag-not-active` for a merged tag.
- `POST hidden` `{ ids (≤200), hidden }` → `{ changed, skipped }`. `POST merge` `{ targetId,
  sourceIds (1-50) }`: earlier merges into a source point at the target; answers the target view.
  `POST :id/unmerge` → `{ tag, draftsSavedSinceMerge }`. `DELETE :id` (409 `blog.tag-in-use`);
  `POST delete` `{ ids (≤200) }` → `{ deleted, skipped: [{id, reason}] }`.
- Audit actions: `blog.tag.save` (`created`, `source`, `localeCount`, `slugChanged`),
  `blog.tag.hide`, `blog.tag.merge`, `blog.tag.unmerge`, `blog.tag.delete`.
- The admin panel relay passes `GET pick` and `POST inline` (the editor) and, since PR 2.2, the Tags
  page routes (list, export, similar, merge-preview, one tag, PUT, hidden, merge, delete, unmerge).
  The editor no longer reads tags from `GET blog/admin/taxonomy` (that answer still carries the
  active tags, with `hidden` for admins, plus `mergedTags: [{ id, name, mergedIntoId }]` for admins
  so a list that shows a version's tags names a merged one by its target; the seller answer leaves
  hidden and merged tags out).

## Categories page (blog upgrade PR 2.1, 23 Dec 2026)

Admin page Blog › Categories (`/content/blog/taxonomy`, `?tab=tags` for the Tags tab; tab row Posts,
Categories, Tags). Code: `apps/admin/src/blog/categories/` (pure model `category-model.ts`, list,
side panel, dialogs); the Tags tab is `taxonomy/tags-section.tsx` until the tags super list (PR 2.2).
- The list is the active tree (top category, then its subcategories indented). Counts: a top row
  shows `liveWithSubcategories` and `allWithSubcategories`, a subcategory its own `live` and `all`.
  Chips: All, Hidden (`shownOnSite` false, so "Hidden by <parent>" too), No description (main
  language), Merged, Archived; merged and archived categories are listed only under their chips.
- Reorder: drag (from 768 px, mouse; handle not a tab stop) or the row menu Move up, Move down and
  Move under… (a dialog of the top categories and Top level). A drop in the lower half of a row goes
  after it; dragged more than 32 px to the right onto a top category it goes first under it. A
  category with subcategories never goes under another (the line turns red and a toast says why).
  Every move is one `POST categories/reorder` with the whole new level; its answer replaces the
  list. Off while a search or chip is on ("Clear the search to reorder"). Moves are announced.
- Row toggle: `PUT categories/:id/shown` at once, with Undo (the same call back). In the panel the
  same switch is part of the form and saved with Save.
- Side panel beside the list from 1024 px, full screen below: language picker (done, no
  description, missing), tabs Details (name, address, parent, description, cover, Shown on site) and
  Search (SEO) with the Google and share previews. A new category's address follows its main name
  until typed. Texts of a language need its name (the API refuses them otherwise). Opening another
  row or closing with unsaved changes asks "Leave without saving?"; a new category with nothing
  typed closes without asking, and Discard on a new one closes it. Save sends `names` and only the
  fields changed in the panel; a row switch, drag or Move under made while the panel is open is
  taken into the fields not being edited, so it is never sent back. Below 1024 px the panel is a
  modal dialog and the page behind it is inert.
- Drag: the row stays in place, faded, and a narrow card moves; the drop line starts with a dot
  where the dropped row will start (indented for a subcategory), red when the drop is refused.
- History tab: not built (no category history read in the API); future item
  `FE-20261223-blog-category-history`.
- Merge into… (`POST categories/merge` with one source), Archive… (off while it has
  subcategories), Undo merge… (says how many drafts stay on the target), Restore, Delete… (only
  when `deletable`; the name is typed).

## Posts list: category, tag and Needs my review (blog upgrade PR 1.3, 23 Dec 2026)

Spec section 7 (/mnt/project-files/design/admin/blog-upgrade/blog-upgrade-fa.html v2, outside the
repo). Builds on the category tree above (PR 1.1).

- `GET blog/admin/posts` and `GET blog/admin/posts/export` take `category` and `tag` (ids). A post
  matches a category when its live or its open version is in the category's set: itself, every
  category merged into it and, for a top-level category, its active subcategories with theirs
  (`categoryFilterSet`, domain/taxonomy-tree.ts; the same set as the `allWithSubcategories` count,
  so the list shows what the count counts). A tag matches the live or the open version carrying it or a
  tag merged into it (`tagFilterSet`, domain/taxonomy-tree.ts; PR 1.2 merges); the list, the
  export and the panel name a merged tag as its target (the panel from `mergedTags`).
- Each row carries `categoryId` and `tagIds` of its open version, else its live one (the version
  whose title it shows). The panel names them from `GET blog/admin/taxonomy`; a merged category
  is shown as its target ("Recipes › Ramadan" for a subcategory) and an archived one is marked
  "(archived)". A post with a category or tags never reads None while the names are unknown: the
  cell and chip say "…" while the taxonomy is read, "Name unavailable" when the read failed and
  "Removed category" or "Removed tag" for an id the read does not hold.
- The export gains `category` ("Parent › Child", a merged category as its target, English name
  first) and `tags` (names, comma-separated) columns; the panel sends them when the Category and
  Tags columns are on screen.
- View `needs-my-review`: posts in review whose open version (in review) the caller neither wrote
  (`created_by`) nor sent (`submitted_by`). It is per caller: `counts['needs-my-review']` is the
  caller's own and zero, with no rows read, without `blog.post.review`. The approve use case still
  checks every writer of the round (separation of duties), so this view is a guide, not the gate;
  in a single-admin Market (self-approval with step-up) the admin's own posts stay under In review.
- The Blog menu item shows that count (`BlogNavBadge`, apps/admin/src/blog/nav-badge.tsx) for a role
  holding `blog.post.read` and `blog.post.review`: the list read with `view=needs-my-review&limit=1`,
  every 60 s while the tab is visible, on focus and at once after a review decision in this tab
  (`refreshBlogBadge`); a failed read clears it. Clicking the count opens the Blog item (All);
  opening Needs my review from the badge is future item `FE-20261223-blog-nav-badge-link`.
- The panel's Tag filter offers every tag in one select; the tags super list and server search
  come with PRs 1.2 and 2.2, and a searchable filter value is future item
  `FE-20261223-blog-tag-filter-search`.
- `tagFilterSet` builds the merge set from every tag of the Market. With thousands of tags, read
  only the tags merged into the same target (by `merged_into_id`, indexed): future item
  `FE-20261223-blog-tag-filter-merged-set` (Mojtaba, review of PR 2157).

## Public reads (blog upgrade PR 4.2, 23 Dec 2026)

What the buyer site reads of categories and tags; rules in `domain/public-reads.ts`, use cases in
`application/public-flow.ts`. PR 4.3 (site pages) builds on these shapes. Every route is anonymous,
Market from the request, `Cache-Control: no-store`, and takes an optional `locale` (a published
locale of the Market, else the default) for category and tag names.

Rules:
- A post shows under its category's merge target (one step), and with no category when that one
  is not on the site (hidden, under a hidden parent, archived). Its tags show through their merge
  targets, hidden ones left out, each once (a post with Lamb and Mutton merged into Lamb shows Lamb
  once).
- A category address: its current slug answers its page; a merged category's slug, or an old slug,
  answers a redirect to the final category's slug; hidden, under a hidden parent, archived or
  unknown is 404 (`blog.not-found`). The same for tags (hidden: 404; a merged tag's target hidden:
  404). Redirects are answers, not HTTP 3xx: the site sends the reader on (as posts).
- A category filter reads its site set: itself, every category merged into it, and each of its
  subcategories on the site with theirs. A hidden subcategory's posts stay on the site (the full
  list) but leave the parent's page. A tag filter reads the tag and the tags merged into it; a post
  holding two of them is one row (EXISTS). An old or merged address filters by where it lives now;
  a category or tag not on the site gives an empty page.
- Counts are distinct live posts (published, live version) over the merge sets. A category or
  tag page reads only the posts of its own set; the taxonomy reads the category and tags of every
  published post's live version on each request (no cache; `FE-20261223-blog-public-counts-cache`).
- A tag's name and description are the asked language's, each falling back to the default
  language's when missing.

Shapes (no account id anywhere; image ids for `blog/public-images/<market>/<id>/<size>`):
- Card (list, upcoming events, and the post with `body`, `seoTitle`, `seoDescription`, `links`):
  `{ id, kind, slug, title, excerpt, coverImageId, coverAlt, categoryId, category: {id, slug,
  name} | null, tagIds, tags: [{id, slug, name}], authorDisplay, sellerId, featured, publishedAt,
  event }`. `categoryId` and `tagIds` are the site's (final, shown) ids, the same as in `category`
  and `tags`.
- `GET blog/posts` (`kind`, `category`, `tag`, `page`, `locale`): `{ items, page, pageSize,
  hasMore }`, featured first then newest.
- `GET blog/posts/:slug` (`locale`): `{ kind: 'post', post }` or `{ kind: 'redirect', slug }`;
  410 `blog.gone`, 404 `blog.not-found` (unchanged).
- `GET blog/events/upcoming` (`locale`): `{ items }`.
- `GET blog/taxonomy` (`locale`): `{ categories: [{ id, slug, name, parentId, position, posts,
  postsWithSubcategories }] (on the site, by position then slug), tags: [{ id, slug, name, posts }]
  (neither merged nor hidden, by name) }`.
- `GET blog/categories/:slug` (`locale`): `{ kind: 'category', category: { id, slug, name,
  parentId, position, posts, postsWithSubcategories, description, seoTitle, seoDescription,
  coverImageId, parent: {id, slug, name} | null, subcategories: [same as taxonomy] } }` or
  `{ kind: 'redirect', slug }`. Texts fall back to the default locale's.
- `GET blog/tags/:slug` (`locale`): `{ kind: 'tag', tag: { id, slug, name, description, posts,
  noindex: true } }` or `{ kind: 'redirect', slug }`. The name and description are the asked
  language's when the tag has it, else the default language's.

## Site pages (blog upgrade PR 4.3, 23 Dec 2026)

The buyer site's blog (`apps/web`, spec section 8, samples 8, 9 and 9b), read only through the
public routes above. Code: `apps/web/src/blog` (reads in `blog-source.ts`, checks of every answer
field in `blog-model.ts`), routes under `apps/web/app/blog`.

- Pages: `/blog` (featured post first and wide on page 1, the top-level category chips with a live
  post, the grid, the upcoming events beside it), `/blog/events` (event posts), `/blog/<slug>`
  (post), `/blog/category/<slug>` (description, cover, the subcategory row: on a subcategory the
  parent's row with "All <parent>" and the siblings, from `blog/taxonomy`) and `/blog/tag/<slug>`
  (always `noindex`). Empty states: no posts yet, nothing in a category or tag, no events, and a
  page past the end ("Back to the first page"). Paging is previous and next (`hasMore`, no total).
- Redirect answers become a 308 to the final slug (the page number kept); unknown, hidden,
  archived and withdrawn (`blog.gone`) all show one 404 page. A fault shows the error state
  (Try again reads the same page again). None of these routes has a `loading.tsx`, so a 404 or 308 is sent before any HTML.
- Every text is a React text node (the body is the closed block list; no markup is ever drawn),
  team texts sit in a `<bdi>` (the block follows the page's alignment, the text keeps its own
  direction), and the CSS uses logical properties, so the pages mirror in
  Persian and Arabic. UI texts are the `blog` messages (the language module).
- Pictures: `<STOREFRONT_IMAGE_ORIGIN>/blog/public-images/<market>/<id>/{thumb,large}`, ids
  checked as UUIDs, the Market the host's. List covers are decoration (the title names the card);
  the post cover and image blocks use the writer's alt text.
- Product cards are live: each product of a `product_cards` block (at most 24 a post) is the
  product page's own read (`search/product-detail/:id`), drawn with the shared product card (Add
  for one Variant, Choose for several). A product not sellable now has no card.
- Event posts show the time in the event's own zone, the status (Postponed, Cancelled, New date)
  and the status note, Register (https only, `noopener noreferrer nofollow`) and Add to calendar:
  `/blog/<slug>/event.ics`, one VEVENT in UTC, 404 when the event is over, cancelled or postponed
  (no date to save yet; the button is hidden too). A past event's card in a list says Ended.
- A post in a subcategory has the breadcrumb Blog › parent › subcategory (parent from the
  taxonomy). The site asks the API with the bare language tag (`fa`, not the site's
  `fa-u-ca-gregory-nu-latn`).
- A seller's post is labelled "From the seller" with no byline.
- Left out (future register): the seller card block (`FE-20261223-blog-site-seller-card`, no
  public store read by id), reading time on list cards and a page total
  (`FE-20261223-blog-site-card-reading-time`), published days in the Market's zone
  (`FE-20261223-blog-site-market-time-zone`), HTTP 410 for a withdrawn post
  (`FE-20261223-blog-site-gone-410`), and scrolling the current chip into view on a phone
  (`FE-20261223-blog-site-chip-scroll`). JSON-LD, sitemap, RSS and the menu link are PR 4.4
  (below), preview 4.5, "From the blog" 4.6 (below).

## SEO, sitemap and RSS (blog upgrade PR 4.4, 23 Dec 2026)

Site side only (`apps/web`), from the same public reads, so only published posts' live versions
ever appear; no API change except the menu page below.

- JSON-LD (`src/blog/blog-structured-data.ts`), only on a listed host: a post is a `BlogPosting`,
  a news post a `NewsArticle`, an event post an `Event` (place, online link or both, status;
  no organiser, the page names none); an event in person with no venue and no address stays a `BlogPosting`
  (Google refuses an Event without a location). Each with the `BreadcrumbList` of the visible
  crumbs. A category page (page 1, with live posts) is a `CollectionPage` with its crumbs. Tag pages
  have none (noindex). The post page and its BreadcrumbList share one trail (`postTrail`).
- Sitemap: child `blog.xml`, listed in the index only while the blog has a live post: `/blog`,
  `/blog/events` while an event post is live, every blog category on the site with a live post
  (`blog/taxonomy`, with subcategories), every live post (list read walked to `hasMore` false,
  at most 100 pages) with its cover as an image entry (https only). Never a tag page. No `lastmod`
  (the read has no update time; `FE-20261223-blog-sitemap-lastmod`). Same gate, ten-minute cache
  and 503 on a fault as the other children.
- RSS 2.0 at `/blog/rss.xml` (`src/blog/blog-feed.ts`): the 20 newest live posts by publish time,
  default language, guid = post id (a slug change keeps a reader's place), escaped plain text. It
  exists on a listed host with the API on (not tied to the indexing switch), is kept ten minutes per
  Market origin, sends `X-Robots-Tag: noindex`, 503 on a fault. Blog pages link it with
  `<link rel="alternate" type="application/rss+xml">` (`PageSeo.feed`). One feed per Market for now
  (`FE-20261223-blog-feed-languages`).
- Menus: `blog` (`/blog`, live) is a site page in `FOOTER_SITE_PAGES`, the one list that the menu
  link picker (mega menu, left menu, slider buttons) and the footer read, so Blog is offered
  everywhere a page is picked. The site names it with the `blog.title` message. As a mega menu "Shown on"
  page it is `/blog` alone; posts and categories keep the default menu
  (`FE-20261223-blog-menu-all-blog-pages`).

## Tags page (blog upgrade PR 2.2, 23 Dec 2026)

Admin page Blog › Tags (`/content/blog/taxonomy?tab=tags`). Code: `apps/admin/src/blog/tags/`
(`tag-model.ts` pure rules, `tags-tab.tsx` list, `tag-panel.tsx`, `tag-dialogs.tsx`). The old
`taxonomy/tags-section.tsx` (add and delete only) is gone.
- A super list on the shared paged list (`PagedSuperList`): tabs are the API chips with counts (All,
  Not on any post, Can be deleted, Missing translation, Hidden, Merged); search; filter panel Shown
  on site, Used by posts, Missing a language; sort name, posts, last used; columns Posts, Posts on
  site, Languages, Last used, Can be deleted; saved personal and shared filters (`lists` key
  `admin.blog.tags`, share key `blog.saved-filter.share`; no views, the chip is the `filter` key);
  Export CSV and XLSX of the view; page numbers or Previous and next by the Market's List paging.
- API additions for the list (in `tag-flow.ts`): query keys `visibility` (shown|hidden), `use`
  (on-posts|not-on-posts), `missing` (a language code) and `paging` (pages|prev-next: no total);
  the answer adds `paging` and `hasNext`, and `chips` (now with `all`) count what the search and the
  filter panel keep. The export takes the same filter keys.
- Row: name with badges (Merged into X, Hidden, Not on any post, Similar to X) and its address
  (the tag view carries `mergedIntoName`). Language codes show as names (`Intl.DisplayNames`). Row menu:
  Edit, Hide from site or Show on site (at once, Undo in the toast), Merge into… (search the tag to
  keep), Delete… (only `deletable`, the name typed; otherwise off with the reason), and Undo merge…
  for a merged tag.
- Bulk (ticked rows of the page): Merge… (two or more active; keeps the busiest by default, shows
  distinct posts from `merge-preview` and each redirect), Hide, Show, Delete… (off when none is
  deletable; says "N will be deleted, M will be skipped" and names the skipped ones after).
  All-matching bulk actions and export of chosen ids wait for the shared list:
  `FE-20261223-blog-tag-bulk-all-matching`.
- Side panel (from 1024 px beside the list, full screen below): counts and last used, language
  picker, name and description per language, address (a change says which old address redirects),
  Shown on site (part of the form, saved with Save through `POST hidden`), the similar-name warning
  from `GET similar` with "Use Lamb instead" (new tag) or "Open Lamb", and the leave guard.
  A Hide, Show or Undo from the list updates the open panel, and Save sends `POST hidden` only when
  the switch was turned in the panel. A merged tag names its target with "Open Lamb". Merge never
  keeps a hidden tag by default and marks hidden ones. No line under the tabs: the words are in Help.

## Post preview (blog upgrade PR 4.5, 23 Dec 2026)

The page editor's preview pattern (storefront PR 1.1) for one version of one post.

- **Start** `POST blog/admin/posts/:id/preview` `{ version: 'open' | 'live' }` or `{ versionId }`
  (any version of this post), use case `blog.start-post-preview` (`blog.post.read`). Mints a
  one-time token `mbp1_…` (32 random bytes), keeps only its SHA-256 in `blog.post_previews`, bound
  to the admin's account and session, the Market, the post and the version, valid 15 minutes
  (CHECK). Audited as `blog.post.preview` (state, number, lifetime; never the token). Answers the
  buyer-site address `<customer origin>/blog-preview?token=…` (`no-store`). 409
  `blog.preview-not-available` (no such version), 503 `blog.preview-unavailable` (no buyer origin).
- **Spend** `POST blog/post-preview` `{ token, locale? }` (anonymous, `public-showcases` limit,
  `no-store`), use case `blog.redeem-post-preview`. One conditional UPDATE spends the link first,
  whatever follows; then the admin's session and `blog.post.read` are checked again (LiveAdminCheck);
  then the version is answered in the public post shape (`postViewOf`, the same code as
  `GET blog/posts/:slug`: category and tags as the site shows them now). Malformed, unknown, spent,
  expired or admin lost: the same 404 `blog.preview-invalid`.
- **Pictures** A version that is not live names pictures `blog/public-images` refuses (PR 4.1). The
  spend also mints a picture key `mbi1_…` (hash in `image_key_hash`, `images_until` = spend + 1
  hour, CHECK). `GET blog/preview-images/:market/:preview/:media/:size?key=…` (anonymous,
  `public-media` limit, Market from the path) serves a rendition only with that link's key, before
  `images_until`, and only for the cover or an image block of the previewed version; everything else
  is 404 `blog.media-not-found`. `private, no-store`, `Referrer-Policy: no-referrer`, nosniff,
  sandbox CSP. The key is in the query, which the API never logs (paths only). Deployment: the load
  balancer, CDN and any proxy in front of the API and the buyer site must drop the query string of
  `blog/post-preview`, `blog/preview-images/*` and `/blog-preview` from their access logs, so
  neither `?token=` nor `?key=` is kept anywhere (Hassan, review of PR 4.5).
- **Site** `apps/web/app/blog-preview` draws the post with `BlogPostPage` (`preview`: no "More in",
  no Add to calendar, whose `.ics` exists only for a live post), a strip with the version's state,
  the tab titled "Preview: <title>", and takes the token out of the address once drawn. The proxy answers it
  like `/page-preview` (`private, no-store`, noindex, no Referer) but never framable: the editor opens
  it in a new tab.
- **Admin** `PostPreviewButton` in the editor's top bar (from `sm` up; on a phone Preview is an item
  of the bar's More actions menu, so the bar stays one row): opens the tab inside the press, then sends
  it to a new link (the open version, else the live one). With unsaved changes a toast says the
  preview shows the last saved version. BFF allows `blog/admin/posts/:id/preview`.
- Rows are never deleted by the API. Future: clean-up job (FE-20261223-blog-post-preview-cleanup),
  Preview from the History tab by `versionId` (FE-20261223-blog-preview-from-history).

## From the blog (blog upgrade PR 4.6, 23 Dec 2026)

The newest live posts that link a product or a brand (the editor's Links tab, `post_links`), shown
on the buyer site's product page and brand page. Joined in the site: the page asks the blog with
the product's id or the brand's page address; catalog never reads the blog's tables.

- API `GET blog/linked-posts` (`blog.view-linked-posts`, anonymous, `no-store`): exactly one of
  `product=<id>` or `brand=<brand page address>`, plus `locale`. Answers `{ items }` of list cards
  (as `GET blog/posts`), at most three (`LINKED_POSTS_LIMIT`), the featured post first, then
  newest. Only the live version of a published post counts: a link only in a draft or an older
  version, or a paused or archived post, is not listed. The filter is a semi-join on
  `post_links (market_id, target_type, target_ref)` (the existing index), so a post is one row.
- The brand address is turned into the active brand's id through the catalog facade
  (`showcaseBrands` `by-slug`, `BlogLinks.brandIdBySlug`): the public brand read keeps its id
  private. An address no active brand has answers no items; catalog down is `blog.unavailable`.
- Site (`apps/web/src/blog/from-the-blog.tsx`, read `loadLinkedPosts` in `blog-source.ts`): the
  section streams in under the page in its own Suspense boundary with no placeholder, waits at most
  1.5 s, and is left out (never an error) when nothing links the page, the API is off, the read
  fails, is slow or answers a malformed body. On the brand page only (not its full list `?all=1`).
  Heading "From the blog" with "All posts" (`/blog`), the blog's post cards (`<bdi>` titles,
  logical CSS, so it mirrors in Persian and Arabic).
- Left out (future register): a brand merged into another (`FE-20261223-blog-linked-brand-merge`),
  the section on store and category pages (`FE-20261223-blog-linked-seller-category-pages`) and a
  short cache of the read (`FE-20261223-blog-linked-posts-cache`).
