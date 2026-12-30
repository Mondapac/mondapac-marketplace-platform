# Storefront SEO settings (package S1)

The Market's SEO settings: the store, the admin API and the public read. Plan:
`seo-admin-settings.md` (sections 2 to 5). Category overrides and focus keywords are S2, the
admin UI is S3 and S4, the buyer app reads in S5, and the effective indexing rule plus the
senior-admin mail are S6 (built in SEO settings phase 3).

## Store

`storefront.seo_settings`, insert-only, primary key `(market_id, version)`. The application
role has SELECT and INSERT only (no update, no delete). Version 0 is the code defaults
(`DEFAULT_SEO_SETTINGS`, indexing off) and has no row. CHECKs repeat the API bounds: the text
rule (no control or format character except U+200C, no line or paragraph separator, no `<` or
`>`, trimmed), the title template holding `{title}`, the ABN checksum, `sameAs` as at most 10
`https://` URLs, verification codes, the GA4 id and a closed `page_templates` shape. Every
row carries `market_id` and `tenant_id`; a Market never reads another Market's versions.
`storefront.outbox` is new with this package (the module had none) for the indexing event.

A save is one unit of work: stale-version check, insert, audit row and (when indexing moved)
the outbox row commit together or not at all. A version taken by a concurrent save answers
`storefront.conflict`.

**ADR-0026 deviation.** The platform market-settings store does not exist yet, so `indexing`
lives in this table (like `assistant.settings`). It moves when that store lands.

## Permissions

| Key                     | Protected                                       | Default roles                            |
| ----------------------- | ----------------------------------------------- | ---------------------------------------- |
| `storefront.seo.view`   | no                                              | platform `viewer` (seedVersion 30 to 31) |
| `storefront.seo.edit`   | no                                              | none                                     |
| `storefront.seo.manage` | yes (admin second factor; refused in acting-as) | none                                     |

## Routes (admin: `@RoutePopulation('admin')`, all answers `Cache-Control: no-store`)

| Route                                             | Needs                                                                      | Body                                                                                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /storefront/admin/seo`                       | view                                                                       | none                                                                                                                                                                           |
| `PUT /storefront/admin/seo`                       | edit                                                                       | `{ expectedVersion, settings }` with siteName, titleTemplate, defaultDescription, defaultShareImage, sellerPages, sameAs, pageTemplates                                        |
| `PUT /storefront/admin/seo/protected`             | manage + step-up `storefront.seo.change-protected`                         | `{ expectedVersion, settings }` with indexing, logo, tradingName, legalName, abn, postalAddress, contactEmail, contactPhone, googleVerification, bingVerification, analyticsId |
| `GET /storefront/admin/seo/history?after=&limit=` | view                                                                       | none (limit 1 to 50, default 20)                                                                                                                                               |
| `POST /storefront/admin/seo/restore`              | edit; also manage + step-up when the old version changes a protected field | `{ expectedVersion, version }` (version 0 = defaults)                                                                                                                          |

Answers of GET, PUT, PUT protected and restore:
`{ version, settings, sampleDataLock, envCeiling, lastChanged }`. `lastChanged` is
`{ version, at, by }` or null at version 0. History items: version, when, who (display name,
never an email), the names of the changed fields and `changes` (revision history phase 3): each
plain field's value before and after, read from the stored versions (version 1 against the code
defaults). An image, the address and the page templates are named only. The public contact
fields show values because the storefront already publishes them (Hassan signed off, 2026-12-19).

Refusals: `validation.failed` 400 with `details.fields[{path, code}]`; `access.denied` 403;
`second-factor.required` or `second-factor.enrolment-required` 403 with `details.actionKey`;
`storefront.conflict` 409 with `details.lastChanged`; `storefront.seo-version-not-found` 404.
The same settings again change nothing (no version, no audit row, no event). A stale version or
a no-op keeps the second-factor proof unspent. Turning indexing on while `sampleDataLock` is
true is `validation.failed` (code `locked`).

## Public read

`GET /storefront/seo` (`@RoutePopulation('customer')`, no session, Market from the host):
`{ seo: { indexing, siteName, titleTemplate, defaultDescription, shareImage, logo, sellerPages,
organization, verification, analyticsId, templates } }`. Never the version, the editor or a
focus keyword. Defaults while nothing is saved. `no-store`; the buyer app caches.

## Audit and events

- Audit `storefront.seo-settings.changed`: before `{version, indexing}`, after `{version,
indexing, changed[], restoredFrom?, stepUpSessionId?, stepUpVerifiedAt?}`. Changed fields are
  names only.
- Event `storefront.seo-indexing-changed.v2` (aggregate `seo-settings`, payload
  `{version, indexing}`), written only when the indexing value moved (including by a restore).
  Phase 3 replaced v1 (payload `{version}`), which stays registered so an older row still decodes
  and is no longer written: the senior admins' mail says on or off without reading the settings
  again. The name differs from the brief (`storefront.seo-indexing.changed.v1`) because the
  event-name rule allows one verb segment.

## Senior admins' mail (phase 3)

When the indexing switch moves, notifications mails the Market's senior admins
(`notifications.seo-indexing-changed-mail` on the v2 event, use case
`notifications.send-seo-indexing-changed-mail`, rule `system`). The recipients come from identity's
`seoIndexingAlertRecipients`: admins of the Market who hold `storefront.seo.manage` (a protected key,
so senior admins only), are active, have a verified email and an active second factor; at most 50.
A contract spec keeps that key equal to storefront's declaration.

- One plain-text mail per recipient, family `account`, mail `notifications.seo-indexing-changed`: the new
  value, the Market and the settings version. No person, no address and no link; the tab's history
  names who changed it.
- At most once: a failed recipient read throws (the delivery is retried); after the inbox mark, a
  failed send is counted and not repeated, and a crash between the mark and the sends loses the
  mail. Accepted (Hassan, Mohammad): the mail is a notice, not the control; step-up, the audit row
  and the tab's history are. Sends share `application/mail-fan-out.ts` with the Offer backlog mail.
- Two quick changes can arrive out of order; the version in each mail tells them apart. A v1 event
  still unpublished at the deploy of phase 3 sends no mail.
- Logs carry counts and ids only. English only (the admin panel is English); a translated mail is
  register item FE-20261217-seo-indexing-mail-languages.

## Environment

- `STOREFRONT_INDEXING` is an off-only ceiling: unset or `off` keeps pages out of the index
  whatever the setting says. It is reported as `envCeiling`; applying the rule is S6.
- `STOREFRONT_SAMPLE_DATA` locks turning indexing on (`sampleDataLock`).

## Personal data

`legal_name`, `trading_name`, `contact_email`, `contact_phone` and the `address_*` columns hold
business identity data, which for a sole trader can be personal data. The public read exposes
them on purpose (organisation markup). Every version keeps a copy and the application role has
no DELETE, so an erasure request needs a purge run as the migration role.

## Pictures of the SEO tab (SEO tab, phase 1)

Two pictures belong to the SEO tab. Both are uploaded as base64 JSON through the shared image
pipeline (type by content, bounded decode, orientation applied, every metadata block dropped; the
upload is never stored) and kept in `storefront.seo_images` and `seo_image_renditions`, with
`site_icon_choices` as the insert-only history of which icon is current (migration
`20261217010000_storefront_seo_images`). The key of a file is `seo-images/<image id>/<size>` (CHECK).

| Route                                                  | Needs | What                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------ | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /storefront/admin/seo-images/share`              | edit  | `{ image }`, JPEG, PNG or WebP, at least 1200 x 630, at most 5 MiB. Written as a 1200 x 630 JPEG. Answers `{ imageId, width, height }`; save `imageId` as `defaultShareImage.ref` with alt text.                                                                                                                                                                                                                                    |
| `POST /storefront/admin/seo-images/site-icon`          | edit  | `{ image }`, a square picture (2 per cent tolerance), at least 512, at most 2 MiB. Writes `favicon.ico` (16, 32, 48), PNG 48, 96, 192, 512, the Apple touch icon 180 (on white) and a maskable 512 (mark in the middle 80 per cent, on white). Only stores and audits the upload: the icon is not used until it is chosen (`PUT` below), so the tab's one Save bar decides when it goes live. Answers `{ imageId, width, height }`. |
| `GET /storefront/admin/seo-images/site-icon`           | view  | `{ version, files }`; `version` null while the leaf icon is shown.                                                                                                                                                                                                                                                                                                                                                                  |
| `PUT /storefront/admin/seo-images/site-icon`           | edit  | `{ imageId }` chooses an uploaded icon (it takes effect on the buyer site now); `{ imageId: null }` is back to the leaf icon. The same choice again writes nothing. An id that is not an icon of this Market is `validation.failed`. Answers like the GET.                                                                                                                                                                          |
| `GET /storefront/admin/seo-images/{imageId}/{size}`    | view  | One stored file of an uploaded picture for the panel's preview before it is saved or chosen (the public routes serve only what is in use): size `share`, `icon-96`, `icon-192` or `icon-512`. `no-store`, nosniff, CSP sandbox.                                                                                                                                                                                                     |
| `GET /storefront/seo-images/{market}/{imageId}/share`  | none  | The share JPEG, `public, max-age=300`.                                                                                                                                                                                                                                                                                                                                                                                              |
| `GET /storefront/site-icons/{market}/{version}/{file}` | none  | One of `favicon.ico`, `icon-48.png`, `icon-96.png`, `apple-180.png`, `icon-192.png`, `icon-512.png`, `maskable-512.png`; `public, max-age=86400`. A new icon is a new version, so a new URL.                                                                                                                                                                                                                                        |

The public `GET /storefront/seo` gains `shareImage.url` (only when the setting's ref is an uploaded
share image of this Market; a ready-made key keeps no url) and `siteIcon` (`null` or
`{ version, hasIcon: true }`). Both come from a separate use case, so a fault there never takes the
SEO read down. Audit: `storefront.seo-image.upload` (`kind`) and `storefront.site-icon.change`
(`removed`, `imageId`; written by the choice, not the upload). The raw body is read as bytes for the two POST routes only (admin cookie and
CSRF header pre-filter in `configure-app.ts`, like the slide images). Not built here (register):
SVG icons.

## Admin page (SEO tab, phase 1; its own page since 18 Dec 2026)

`/settings/storefront/seo` (`apps/admin/src/seo`), its own page in the Storefront settings group (no tab row since 18 Dec 2026), one save
bar for the whole tab. Cards: Status (read only), Search appearance with the search-result and
shared-link previews, Site icon, Page types (a table and a drawer; a drawer only changes the draft)
and History (the last 20 versions, each with Restore as its own action; it waits while the tab has
unsaved edits). A save writes `PUT /storefront/admin/seo` (texts, share picture, templates; `sameAs`
is sent back unchanged because the edit PUT needs every edit field) and then, when the icon changed,
`PUT .../site-icon`. Only `storefront.seo.edit` fields are in this phase, so there is no step-up.
Not built (register): a "use the square mark from Logo" button for the icon.

## Admin tab, phase 3 (protected cards)

With `storefront.seo.manage` the tab also changes the protected fields (`src/seo/protected-cards.tsx`):

- **Status** gains the switch "Let search engines list the site". Turning it on opens a launch check
  (four items, all to be ticked); turning it off needs none. It is disabled while `sampleDataLock` is
  true. A badge says when a saved `on` is not in force here (env ceiling off or sample data).
- **Contact** (was Business details): contact email and phone (E.164). Since footer management phase 4
  the legal name, trading name, ABN and postal address are edited only in Settings › Business details
  (the settings module), and the card links there. The tab sends `logo`, `abn`, `tradingName`,
  `legalName` and `postalAddress` back as saved; their columns stay (register item
  FE-20261219-seo-business-columns-drop) and the buyer site no longer reads them.
- **Verification & analytics**: the Google and Bing codes and the GA4 id, with the note on GA4
  enhanced measurement.

The one save bar writes `PUT seo` (when an edit field changed), then `PUT seo/protected` with every
protected field on the version the first call answered, then the site icon. The protected call goes
through the shared step-up dialog (`useGuardedCall`, action `storefront.seo.change-protected`), so the
two-step code is asked only when a protected field changed. When the edit part saved and the protected
part did not (refused, a version clash or a closed code dialog), the protected changes stay in the
draft with a message. When nothing saved yet, closing the code dialog keeps the draft and shows nothing. Without the manage key the cards are read only and there is no switch.

The page compares protected values the way the API stores them (NFC, trimmed, email in lower case,
country and GA4 id in upper case), so a saved value never shows as a change again. The switch is a
checkbox row, like the other settings rows. A user with only `storefront.seo.manage` can save the
protected cards; the edit fields then show read only.

## Known gaps (tracked)

- The database CHECK for invisible characters lists the common `Cf` ranges by hand; the API's
  `\p{Cf}` also covers rarer ones (for example the tag characters U+E0000 to U+E007F). The API
  is the control; widen the list when the next migration touches the table.
- `page_templates` is checked for its six page types in the database; the keys and text bounds
  inside each page type are checked by the API only.

## Buyer app (S5, phase 2: the site reads the settings)

`apps/web/src/seo/seo-settings.ts` reads `GET storefront/seo` once a minute per Market (calls that
arrive during a read share it). A failed, off or slow read (1.5 s) answers the code defaults and is
tried again after ten seconds: the message catalogue's store title and description, the code title
template, no share image and the leaf icon. Every field of the answer is checked again before use
(plain text and its bounds, `{title}` in the title template, the share image path only on the API's
`seo-images` route, the icon version a UUID).

- **Titles and descriptions.** `siteName` is the site name in titles, `og:site_name` and the manifest;
  `titleTemplate` wraps each page's own name (`{title} | {site}`); `defaultDescription` is the root
  and manifest description. `pageMetadata` takes an optional `template` (page type and values): the
  admin's template for that type fills the title and description the page has no text of its own
  for (a category's or system page's own SEO text wins; a template with a placeholder that has no
  value is skipped). The home template title is the whole title. Filled in one pass: a value that
  holds `{x}` is never read again. `{count}` is not filled yet (future register).
- **Share image.** `shareImage.url` (an API path) is linked on `STOREFRONT_IMAGE_ORIGIN` for `og:image`
  and the Twitter card where a page has no image of its own; none without an image origin.
- **Icons.** `siteIcon` (`{ version, hasIcon }`) switches the head and manifest icons to the
  versioned files of `GET storefront/site-icons/<market>/<version>/<file>`. The fixed
  `/favicon.ico` (`app/favicon.ico/route.ts`) serves the uploaded `favicon.ico`, else the leaf
  `.ico` (`src/seo/default-favicon.ts`, made from `public/icons/icon-512.png`; the path was a
  404), a day of cache for the upload, five minutes for the leaf.
- **System pages.** The SEO title and description an admin writes in the page editor for Home,
  Offers and Sellers (`GET storefront/pages/<key>`, `page.seo`) are now used (they were saved but never
  read); `src/storefront/system-page-seo.ts`.
- **Phase 3 (buyer site).** See the next section.

## Buyer app (phase 3: indexing rule, verification, analytics, OnlineStore)

- **Indexing rule.** `src/seo/indexing.ts`: the site is indexable only when all three hold:
  `STOREFRONT_INDEXING=on` (the env ceiling), no sample data (`SAMPLE_DATA`), and the Market's panel
  switch `indexing` is `on` in `GET storefront/seo` (any other value is off). robots.txt and the
  sitemap read the settings only when the first two hold; the proxy (`X-Robots-Tag`, CSP) and the
  layout read them on every request anyway, for the analytics id. All share one 60 s cache entry per
  Market (`readSiteSeoWith`, 1.5 s time-out everywhere).
- **Faults.** A failed refresh keeps the last good answer for at most ten minutes (`SEO_STALE_MS`), so
  a short API fault never sends `noindex` to a crawler; past that, or with no good answer yet, the code
  defaults apply and indexing is off. A failure never turns indexing on. This narrows the plan's
  "defaults and indexing off on error" (seo-admin-settings.md 3.2 item 6), accepted in review by Hassan
  (security): the cost is that a switch turned off just before an outage can stay on for up to ten
  minutes.
- **Verification.** The Google (`google-site-verification`) and Bing (`msvalidate.01`) codes are in
  the home page head only (`src/seo/home-seo.ts`), whatever the indexing state, so a site can be
  verified before launch.
- **Analytics.** `analyticsIdOf` (`src/analytics/ga4-config.ts`): the panel's GA4 id for the request's
  Market wins; `STOREFRONT_GA4_IDS` is the fallback while the panel has none. The proxy's CSP, the
  layout's tag, the cookie settings page and the consent action all use it. Checkout is the exception: its document
  holds Stripe's card fields (PCI DSS 4.0 6.4.3), so it never loads the tag and its CSP allows no
  Google host (`mayMeasureDocument`, and `analyticsAllowed` in the shop's root layout only).
- **OnlineStore.** The home page node gets `legalName`, `alternateName` (the trading name when it
  differs from the site name), `address` and `taxID` (the ABN) from Settings › Business details, and
  `sameAs` (the enabled links) from the Social media settings, all through the footer's answer
  (`settings/public/footer`), and `email`, `telephone` from the SEO Contact card, so the
  two never differ (Q1, option A); `logo` is the uploaded site icon at 512 px on an https image
  origin. The Appearance logo is not used: its largest size is 80 px high and Google needs at least
  112 px (register item FE-20261217-site-logo-seo-size). The S1 columns `logo`, `abn` and `sameAs`
  are not read by the buyer site.
