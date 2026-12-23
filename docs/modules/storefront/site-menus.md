# CMS › Menus: the left menu and the Browse menu (Menus upgrade PRs 2.1, 2.2 and 3.1)

Design `design/storefront/menus/menus-upgrade-fa.html` (v7, sections 6, 7 and 10). The two fixed menus of the
buyer site, each one document with its own draft, publish and versions, in the pattern of the footer and the mega
menus. Before, both were slots of one navigation page, so publishing one published the other too.

**2.1** stored the menus; nothing changed for buyers or admins. **2.2** gives the site one public read of both
menus (below, "The public read"), in place of `GET storefront/navigation`. The admin still edits both in the older
form until the new page (3.1 and 3.2); what buyers see does not change on the day the site moves to the new read.
**3.1** opens the left menu: the new CMS › Menus page and its left menu editor (below, "The admin page (PR 3.1)"),
and the site draws its "Show more" line and outside links. The Browse menu stays in the older form until 3.2.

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

`OPEN_SITE_MENUS` names the menus whose editor is the new one: **`left`** since 3.1. A write of a menu not named is
refused with `storefront.site-menu-not-open`, so nobody can store a version that the older form would then silently
ignore. Reads always work, and answer `open` for each menu.

The older navigation route gives up an opened menu's section in the same PR (`SLOT_OF_MENU` in
`application/navigation-flow.ts`, `left` is `rail`):

- `PUT storefront/admin/navigation/draft` refuses that slot as an unknown field (`validation.failed`), and the draft
  it writes carries the slot's placements of the current draft unchanged.
- `POST storefront/admin/navigation/approve` is refused with `storefront.site-menu-waiting` (409) while an opened menu
  has no stored row and the history converted from the navigation page ends in a draft: approving would publish that
  waiting change of the menu through the older page. A save, publish or restore in the new editor stores the history,
  and then the approval works again. The panel says to publish or change the left menu first.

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

## The public read (PR 2.2)

`GET storefront/menus?language=fa` (`storefront.view-public-site-menus`, rule `anonymous`, no session, rate limit
class `public-catalogue`, `no-store`) answers both menus in one read, so a page of the site asks nothing more than it
did with `storefront/navigation`:

`{ language, left: { version, links, showMoreAfter }, browse: { version, shortcuts, categories: { automatic, items } } }`

- **What is published.** `publishedSiteMenu` reads the newest readable published version, stored or converted from
  the navigation page by the same `historyOf` the editor reads, or the default menu (version 0). A damaged row is
  passed over. No draft is ever answered.
- **Links** (left items, Browse shortcuts): `{ id, label, icon, ownName, href, newTab, external }`, only those
  `shown` and live (`siteMenuLinkStatus`, then `siteLinkOf` of `domain/site-links.ts`, the rule and addresses of
  the mega menus). A label the admin left empty is `sitePageName` for a page of the site (the site's own English
  name, which it shows in the buyer's language), else `siteNameOf`: the category or product name in the asked
  language, or a landing page's title; `ownName` is then true.
- **Show more**: `showMoreAfter` counts the live links above the line; null when nothing live is above or below it.
- **Browse categories**: `items` are `{ id, categoryId, label, href }` of the chosen categories that are shown and in
  catalog's menu (`inMenu`); `label` is null for the category's own name. `automatic` is true when the admin chose
  every top category, or when none of the chosen ones is live: the site then draws the top level of its tree.
- **How fresh.** Liveness is asked of the owners on every drawing. A drawing is kept in the process for 15 seconds
  (`SITE_MENU_MEMORY_MS`), by Market and language only, never by version: a converted menu keeps version 1 while the
  navigation page changes. An answer catalog could not complete is not kept. The site keeps one at most 45 seconds
  more (its shell read). A `language` buyers cannot read is the default one.
- A fault is `access.unavailable` (503): the site then shows its usual left links and the top categories.

**Translations.** A publish of a menu, and an approval of the older navigation page while it still holds them, record
`storefront.site-menu-texts-changed.v1` (no text; the aggregate is the menu, or the navigation page).
`storefront.sync-site-menu-texts` re-reads what buyers see of both menus and hands the labels admins wrote to
languages as `page.sm-left.<entry id>.label` and `page.sm-browse.<entry id>.label`, hidden and not-live entries
too. A label left empty has no text: the site and catalog name it in every language. Buyers get Reviewed
translations only. A navigation approved before this PR gets its texts at its next approval.

**The site** (`apps/web/src/storefront/site-menus.ts`, `shell-source.ts`): the shell reads `storefront/menus` with
the buyer's language. Left menu: the answered links, a site path or an https address (checked again), a page's name in the buyer's language when
`ownName` (or the admin wrote exactly its English name); the usual four links when there is none. Browse drawer:
the chosen categories, each found in the live tree with its subcategories, or the top level. The four fixed
shortcuts of the drawer and the phone links stay as they are until 3.3. Since 3.1 the left menu on a computer draws
the links below `showMoreAfter` behind a Show more / Show less button (`aria-expanded`; open while the buyer is on
one of those pages; none when no link stays above the line), and opens an outside link, or a site page the admin
asked to, in a new tab with `rel="noopener noreferrer"` and a spoken "(opens in a new tab)".

## The admin page (PR 3.1)

Admin panel `apps/admin/src/content/site-menus/`, design v7 sections 5 and 6. CMS › Menus (`/content/menus`, read key
`storefront.page.read`) lists the two menus, always both, so it is a plain table, not a super list; on a phone each row
is a card. Left menu opens `/content/menus/left`; Browse menu still opens the older form at `/content/navigation`,
which now edits only the Browse categories and links back to Menus. The line at the top links to CMS › Mega menus for
who holds `storefront.mega-menu.read`.

The left menu editor: the items in one column between the fixed rows Browse products and My account, with the Show
more line as a row that is dragged among them (a toggle switches it on and off); the open item's form beside it (Links
to with Change link, Label, Icon, Show to buyers as a toggle, Move up, Move down, Remove with Undo); a preview of the
unsaved draft on a computer and a phone (in a dialog below 900px), leaving out what buyers do not get. Save draft,
Publish (with what changes by name, and a warning when no link would be live), Version history with Restore, and in
More actions: Add the usual links and Reset to default. The link dialogs are the mega menus' own, with the page list
read through `storefront/admin/site-menus/link-pages`, so an editor needs no mega menu key. The panel server
(`src/server/bff.ts`) allows the three reads, the draft (60 KiB body) and the publish and restore commands.

**Deploying.** Start the API before the site: a new site against an older API gets 404 from `storefront/menus` and
shows its usual left links and the top categories until the API is up.

## Notes for the later PRs

- **3.1 (left), done.** The same steps wait for the Browse menu in 3.2: add `browse` to `OPEN_SITE_MENUS`, and the
  waiting-draft guard and the slot refusal follow `SLOT_OF_MENU` by themselves (`drawer-categories`). The older form
  then has nothing left to edit: 3.2 removes `/content/navigation` and points Menus › Browse menu at its own editor.
- **3.1 (left) and 3.2 (browse)**: in one PR, add the menu to `OPEN_SITE_MENUS`, take its section out of the older
  form **and** make the older route refuse a change of that section. Deploying one without the other gives a menu two
  editors. An unpublished change of that section may still wait in the older draft on that day: publishing another
  section there would publish it too, and silently change version 1 of a menu that has no row yet. So either the older
  route also refuses to publish such a draft, or opening the menu stores its converted history first. Add the routes to `apps/admin/src/server/bff.ts` with a body limit above the default 16 KiB for the draft
  (a document may be 32 KiB).
- **3.1, done**: the site's left menu draws `showMoreAfter` (desktop only) and outside links (`newTab` with
  `rel="noopener noreferrer"`). Link ids of a converted menu are by order (`link`, `link-2`, ...), so swapping two
  links in the older form moved a label's translation to the other; the older form no longer changes the left menu,
  and its first write in the new editor stores the ids.
- **3.3**: the left menu preview's phone note ("from the next site update") goes when the phone drawer shows them.
- **3.3**: the drawer's shortcuts come from `browse.shortcuts`, and the left links end the phone Browse drawer
  ("More from Mondapac", without the addresses already above or in the bottom bar). Then remove
  `GET storefront/navigation` and `storefront.view-published-navigation`.

## Deferred (register: docs/future-enhancements)

Nothing new here. Those of the whole upgrade are in the register already: FE-20261223- `storefront-menus-link-badge`,
`storefront-left-menu-submenu`, `storefront-menus-scheduling-audiences`, `storefront-menus-click-stats`.
