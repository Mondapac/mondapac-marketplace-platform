# CMS › Footer: the footer document (phase 1, API)

The footer of the buyer site, managed by admins on a new page CMS › Footer (`/content/footer`, below
Menus). Design: `design/storefront/footer-management/footer-management-fa.html` v3 (john's decisions Q1-Q4,
18-19 Dec 2026). Build phases: 1 API (this page), 2 admin page, 3 storefront render, 4 Business details page
(legal name, ABN, address in one place) and removal of the old `footer.*` message keys.

## The document

One JSON document per Market, five areas, each with one data source:

| Area         | In the document                                                                                                     | Not in the document (own source)                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Trust bar    | `shown`; up to 4 items: `id`, `icon` (closed list), `title` ≤40, `shortTitle` ≤22 (phone 2x2), `text` ≤100, `shown` | —                                                                                                                                         |
| Brand        | `about.text` ≤200                                                                                                   | Logo: Appearance                                                                                                                          |
| Contact      | switches `supportEmail`, `deliveringTo`, `socialLinks`                                                              | Email: Support contact; networks: Social media                                                                                            |
| Link columns | 2-4 columns: `id`, `title` ≤40, 1-8 links: `id`, `label` ≤40, `target`, `shown`                                     | —                                                                                                                                         |
| Bottom bar   | `paymentMarks` (several of visa, mastercard, amex, apple-pay, google-pay), `backToTop`                              | Company line (year, legal name, ABN): Business details (phase 4); legal links Terms, Privacy, Cookie settings are always drawn by the app |

A link target is one of `site-page` (a key of the closed list `FOOTER_SITE_PAGES` in `domain/footer.ts`),
`info-page` (an information page of Content › Pages), `category` (an id), `path` (a site path) or
`external` (`https` only, no user name or password, no port, ≤300, and kept exactly as sent: a URL the
parser would rewrite, such as `https://x.example` without its `/`, is refused; a site path never holds `//`). Ids are short codes (a-z, 0-9, `-`):
unique per list, links unique across the document, because the translation keys are built from them.
Texts are plain one-line text: no control characters and no `<` or `>` (code `markup`). Every address the
buyer app receives is built by code from the target.

Default footer: Market data (tax wording, city, payment provider), so it is configuration:
`config/storefront-footer-defaults/<MARKET>.json` (`{ market, note?, document }`, checked like an admin's
save at start-up; a bad file stops the API). `AU.json` holds the texts of design section 5. A Market with
no file starts from the Market-neutral built-in `DEFAULT_FOOTER` in `domain/footer.ts`. Buyers see the
Market's default until the first publish, and "Reset to default" saves it as the draft.

Hidden links (john's Q3): a link whose page is not live is left out for buyers and gets a status for the
admin: `page-not-live` (a coming-soon site page, or an information page with no published version),
`category-archived`, or `unknown` (catalog could not answer: left out, never guessed). The coming-soon
flags of the site pages are code in `FOOTER_SITE_PAGES`; when the buyer app ships one of those pages, its
entry turns live in the same change. A column with no live link is left out.

## Draft, publish, restore (like Menus)

- `storefront.footer_versions`: insert-only, primary key `(market_id, version)`; `kind` draft or published;
  `restored_from`; the document as JSONB (CHECK: an object, ≤64 KiB). The newest row is the working copy;
  the newest published row is what buyers see. Grants SELECT, INSERT only.
- Save draft, publish and restore each append the next version and carry `expectedVersion` (the version
  the screen was loaded from); a stale one is `storefront.conflict` (409), so two admins never overwrite
  each other. Saving the same document again changes nothing.
- Publish needs a draft newer than the published version (`storefront.nothing-to-publish`, 409). Restore
  copies a published version into a new draft (`storefront.version-not-found`, 404, for any other).
- The admin view lists the last 30 published versions with who, when, `restoredFrom` and the sections that
  changed against the version before (no super list: under 50 rows).
- A stored document is checked again on read; a row that fails is never served: buyers and the
  translation sync take the newest readable of the last 10 published versions (else the Market's default).
- A save, publish or restore runs in a short write unit that reads only the newest version; the admin
  view (history, page and category lookups) is read afterwards in a read-only unit.
- `restored_from` is a foreign key to `(market_id, version)` of the same table (rows are never deleted).
- Growth: one row (about 8 KiB at most) per save, publish or restore; a busy Market makes a few hundred
  a year. Reads use the primary key and the partial index on published rows, so no retention job is
  needed now; if the table ever passes about 100 000 rows, keep the published rows and the newest drafts.

## Permissions, audit, events

- `storefront.footer.read` (view), `storefront.footer.edit` (save draft), `storefront.footer.publish`
  (publish and restore; protected). No default role holds them; a platform admin adds them to a role.
- Audit: `storefront.footer.draft-saved`, `storefront.footer.published` (version and changed sections),
  `storefront.footer.restored` (version and source). Never a text.
- Blocked words: draft texts holding one are listed by path in `blockedFields` (a warning, the draft is
  saved; owner decision Q2 of blocked words).
- Publishing appends `storefront.footer-published.v1` (aggregate: the Market's footer, a fixed id per
  Market; payload: the version). Storefront's own subscriber `storefront.sync-footer-texts` (no inbox)
  re-reads the published footer and hands its visible texts to languages under `page.footer.`
  (`trust.<id>.title|short|text`, `about`, `columns.<id>.title`, `links.<id>.label`), as ICU literals.
  Hidden items and links are not sent. The worker job `storefront.sync-default-footer-texts` (at start, then hourly)
  does the same for the Market's default footer, which buyers see until the first publish.

## Routes

| Route                                                                 | Use case                            | Rule                        |
| --------------------------------------------------------------------- | ----------------------------------- | --------------------------- |
| `GET storefront/admin/footer`                                         | `storefront.view-footer`            | `storefront.footer.read`    |
| `PUT storefront/admin/footer/draft` `{ expectedVersion, document }`   | `storefront.save-footer-draft`      | `storefront.footer.edit`    |
| `POST storefront/admin/footer/publish` `{ expectedVersion }`          | `storefront.publish-footer`         | `storefront.footer.publish` |
| `POST storefront/admin/footer/restore` `{ expectedVersion, version }` | `storefront.restore-footer-version` | `storefront.footer.publish` |
| `GET storefront/footer?language=fa`                                   | `storefront.view-public-footer`     | anonymous                   |

The public read lives in storefront, which owns the document; the buyer app reads it beside
`GET settings/public/footer` (social links, ABN) and caches both with its other public settings
(phase 3), and draws its built-in footer on any error, so the footer is never empty. With a Published
language each text with a Reviewed translation answers it; a translation must pass the checks of the English it replaces
(no markup, no hidden characters except a half-space inside a Persian or Arabic word, at most twice the field's length), else the English stays. Translations
follow a publish through the event, so for a short time after a publish a changed text shows in English.
The public read asks Content › Pages only when the published footer links to an information page or a path. Every answer is `no-store`; writes need the admin session's CSRF token.

## Buyer site (phase 3)

The buyer app (`apps/web`) draws the footer from `GET storefront/footer?language=<locale>` (language only
when it is not the default), read with the other shell reads (`storefront/shell-source.ts`), beside
`settings/public/footer` (social links, ABN) and `notifications/support-contact` (the email). Every answer
is read again before it reaches a page (`storefront/footer-page.ts`): plain texts, a link is a site path
(one leading `/`) or plain https, and whether a link opens in a new tab is decided from its address, never
from the answer's flag. An answer that is not well formed, a failed read or the API off draws the built-in
footer (`BUILT_IN_FOOTER`, Market-neutral, only pages the app serves), so the footer is never empty.

- Language: only a plain code (`fa`, `ar`) asks for translations; a regional code such as `fa-IR` shows the English texts.
- Trust bar: the long title and text on tablet and desktop; on a phone a 2x2 grid with the short title
  only. The about text shows only its first sentence on a phone.
- Contact lines: support email from Support contact (the built-in address while none is set);
  "Delivering to ... Change" opens the Deliver-to window; social icons from Social media.
- Bottom bar: `© {year} {company}` with the year from the clock, the legal name from Settings › Business
  details (the brand name while none is set) and ` · ABN` from the same page (phase 4; the public read
  `settings/public/footer` carries `legalName`, `tradingName`, `abn` and the address, the address only when
  all five parts are set); Terms, Privacy and Cookies are always drawn; the
  chosen payment marks (drawn in the brand's colours, no official artwork bundled) and the Back to top button.
- Drift guard: `test/footer-page.spec.tsx` checks every link of the built-in footer, and every site page
  the API marks `live` in `FOOTER_SITE_PAGES`, against the real routes of `apps/web/app`.
- Phase 4 removed the old `footer.*` message keys (trust, about, columns and their links) and their draft
  fa/ar rows; `footer.email` stays (the contact form and the assistant read it).

## Deferred (register: docs/future-enhancements)

FE-20261219-storefront-footer-newsletter, -app-badges, -per-market, -scheduling, -support-phone, and
FE-20261218-storefront-tabs-by-permission, and from phase 2 FE-20261219-storefront-footer-preview-language
(fa and ar preview) and FE-20261219-storefront-footer-view-on-site.

## Admin page (phase 2)

CMS › Footer at `/content/footer` (`apps/admin/src/content/footer/`), below Menus, shown with
`storefront.footer.read`. One draft form: trust bar, brand and contact switches, link columns (2-4, up to 8
links; target kinds site page, info page, category, path, external with its punycode host shown), bottom bar
(payment marks as checkboxes, Back to top switch), a live preview of the unsaved draft (desktop and phone;
links to pages that are not live are left out as on the site) and a Version history dialog with Restore.
Save draft needs `storefront.footer.edit`; Publish, Restore and Reset to default's publish step need
`storefront.footer.publish`. Every change sends the `version` the screen was loaded from; a 409
`storefront.conflict` asks the admin to reload. Reset to default saves the Market's default as a new draft.
The Persian preview toggle of the design is not built: translations are reviewed in Content › Translations
(`page.footer.*`).
