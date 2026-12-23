# CMS › Menus: the left menu and the Browse menu (Menus upgrade PR 2.1, API)

Design `design/storefront/menus/menus-upgrade-fa.html` (v7, sections 6, 7 and 10). The two fixed menus of the
buyer site, each one document with its own draft, publish and versions, in the pattern of the footer and the mega
menus. Before, both were slots of one navigation page, so publishing one published the other too.

**Nothing changes for buyers or admins with this PR.** The site still reads the navigation page
(`GET storefront/navigation`) and the admin still edits it there. The new read has its place in PR 2.2, the new
page in 3.1 and 3.2.

## The document

One closed JSON object per menu (`domain/site-menu.ts`, at most 32 KiB). An unknown field is refused.

- **left**: `{ items: [link], showMoreAfter }`. At most 12 items. `showMoreAfter` is how many stand above the
  "Show more" line, or null for no line.
- **browse**: `{ shortcuts: [link], categories: { automatic, items: [{ id, categoryId, label, shown }] } }`. At most
  8 shortcuts and 30 categories. With `automatic` on, the site shows every top category and `items` waits unused.
- A **link** is `{ id, label, icon, target, shown }`. `target` is a target of `domain/link-targets.ts`, shared with
  the mega menus. `label` (at most 40 characters) is null for the live name of the page, category or product; a
  custom link must have one. `shown: false` keeps the entry in the document, never on the site.
- Ids are short codes, unique in the document. `linkStatus` and later the translations are found by them.

## Versions

Table `storefront.site_menu_versions` (migration `20261223230000`): one row per save, publish and restore, inserted
and never changed (the application role has only SELECT and INSERT). Key: Market, menu, version.

- The newest row is the working copy; the newest `published` row is what an admin published last.
- Every write sends the `expectedVersion` it started from. An older one, or a lost race on the primary key, is
  `storefront.conflict`, and nothing is written.
- Restore copies a published version into the draft. Buyers see nothing until it is published, so it needs
  `navigation.edit` only, as in the older form.
- A save or restore of the same document writes no row. A damaged row is passed over, never served.
- Growth: one row per saved change, a few KB each. No limit and no clean-up; the history reads the last 30
  published rows through a partial index.

## Today's data: converted on read

There is no data migration. While a menu has no row, its history is read from its part of the navigation page
(`siteMenuFromNavigation`): the published page is version 1, and a draft that changes this menu is the next one. The
same page always gives the same versions and entry ids. The first write stores those versions, with their own time and
admin, and then its own, in one unit of work. From then on the navigation page says nothing about that menu, while
the other menu still follows it.

- `rail` becomes the left menu, `drawer-categories` the Browse categories, with the default four shortcuts (they
  were fixed in the site).
- An empty left list becomes the default menu, and a category list with nothing switched on becomes `automatic`:
  that is what the site shows for them today.
- A label that is the site's own English name of its page becomes null, so it still follows the buyer's language.
- A link to a page without an address of its own is left out; the site never showed it.
- `drawer-popular` is not converted: popular searches belong to Settings › Storefront › Site search.

## One editor at a time

`OPEN_SITE_MENUS` names the menus whose editor is the new one. It is **empty** now: every write is refused with
`storefront.site-menu-not-open`, so nobody can store a version that the older form would then silently ignore.
Reads always work, and answer `open` for each menu.

## Routes

All under `storefront/admin/site-menus`, `no-store`; writes need the CSRF token and answer the whole admin view.
`:menu` is `left` or `browse`.

| Route                                               | Use case                               | Permission                      |
| --------------------------------------------------- | -------------------------------------- | ------------------------------- |
| `GET`                                               | `storefront.list-site-menus`           | `storefront.page.read`          |
| `GET :menu`                                         | `storefront.view-site-menu`            | `storefront.page.read`          |
| `GET link-pages`                                    | `storefront.list-site-menu-link-pages` | `storefront.navigation.edit`    |
| `PUT :menu/draft` `{ expectedVersion, document }`   | `storefront.save-site-menu-draft`      | `storefront.navigation.edit`    |
| `POST :menu/restore` `{ expectedVersion, version }` | `storefront.restore-site-menu-version` | `storefront.navigation.edit`    |
| `POST :menu/publish` `{ expectedVersion }`          | `storefront.publish-site-menu`         | `storefront.navigation.approve` |

The permissions are those of the older form, so nobody gains or loses access; `navigation.approve` stays protected.

- List: `{ items: [{ menu, status, version, counts, updatedAt, updatedBy, open }] }`. `status` is `default` (never
  changed), `draft`, `published` or `changed` (published, with unpublished changes).
- Menu: `{ menu, open, status, version, hasDraftChanges, draft, published, linkStatus, blockedFields, versions,
  defaults, choices }`. `linkStatus` is asked on every read. `defaults` is what "Reset to default" puts in the draft.
- `link-pages`: the page list of the mega menu picker (`q`, `ids`, `page`, `pageSize`; see mega-menu.md) for the
  editors of these menus. It has its own route and use case because an access rule names every key it needs, never
  "one of" (ADR-0018). It names unpublished landing pages, so it needs edit, not read. `use` is refused: which
  pages a mega menu may be given to is not theirs.

Refusals: `validation.failed` (400, `details.fields`), `storefront.site-menu-not-found` and
`storefront.version-not-found` (404), `storefront.site-menu-not-open`, `storefront.conflict` and
`storefront.nothing-to-publish` (409), `access.unavailable` (503).

Audit: `storefront.site-menu.draft-saved`, `.published` and `.restored`, with the menu, versions and counts, never a
text. Storing the converted history is not an action of its own.

## Notes for the later PRs

- **2.2 (public read)**: read the stored history, or the converted one while there is no row, through the same
  function, so the site does not change on the day it is switched over. Name an entry without a label by
  `sitePageName`, or by its category or product, and keep the rule that the site's own names follow the buyer's
  language. Ask liveness on every read; a cache holds at most 60 seconds and is not keyed on the version alone. When
  no category is live, fall back to the top categories. Publish emits no event yet: add it with the translations, and
  sync the texts of menus published earlier too.
- **3.1 (left) and 3.2 (browse)**: in one PR, add the menu to `OPEN_SITE_MENUS`, take its section out of the older
  form **and** make the older route refuse a change of that section. Deploying one without the other gives a menu two
  editors. An unpublished change of that section may still wait in the older draft on that day: publishing another
  section there would publish it too, and silently change version 1 of a menu that has no row yet. So either the older
  route also refuses to publish such a draft, or opening the menu stores its converted history first. Add the routes to `apps/admin/src/server/bff.ts` with a body limit above the default 16 KiB for the draft
  (a document may be 32 KiB).

## Deferred (register: docs/future-enhancements)

Nothing new here. Those of the whole upgrade are in the register already: FE-20261223- `storefront-menus-link-badge`,
`storefront-left-menu-submenu`, `storefront-menus-scheduling-audiences`, `storefront-menus-click-stats`.
