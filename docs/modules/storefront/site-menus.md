# CMS › Menus: the left menu and the Browse menu (Menus upgrade PRs 2.1, 2.2, 3.1, 3.2 and 3.3)

Design `design/storefront/menus/menus-upgrade-fa.html` (v7, sections 6, 7 and 10). The two fixed menus of the
buyer site, each one document with its own draft, publish and versions, in the pattern of the footer and the mega
menus. Before, both were slots of one navigation page, so publishing one published the other too.

**2.1** stored the menus; nothing changed for buyers or admins. **2.2** gives the site one public read of both
menus (below, "The public read"), in place of `GET storefront/navigation`; what buyers see does not change on the day the site moves to the
new read.
**3.1** opens the left menu: the new CMS › Menus page and its left menu editor (below, "The admin page (PR 3.1)"),
and the site draws its "Show more" line and outside links. **3.2** opens the Browse menu: its own editor (below, "The
Browse menu editor (PR 3.2)"); the older navigation form is gone from the panel. **3.3** has the site draw the published Browse
shortcuts and the left menu links at the end of the phone Browse drawer, and removes the older navigation routes
(below, "Shortcuts and phone links on the site (PR 3.3)").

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

`OPEN_SITE_MENUS` names the menus whose editor is the new one: **`left`** since 3.1 and **`browse`** since 3.2. A
write of a menu not named is
refused with `storefront.site-menu-not-open`, so nobody can store a version that the older form would then silently
ignore. Reads always work, and answer `open` for each menu.

The older navigation routes (`storefront/admin/navigation`: read, draft, restore, approve) gave up each opened
menu's section in the PR that opened it, and were removed with `GET storefront/navigation` in 3.3. The navigation
page's stored versions stay in the database: they are read only to convert a menu that has no row yet (above), and
the page routes never reach that page (`storefront.page-not-found`).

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
the chosen categories, each found in the live tree with its subcategories, or the top level; since 3.3 the shortcuts
and the phone links (below). Since 3.1 the left menu on a computer draws
the links below `showMoreAfter` behind a Show more / Show less button (`aria-expanded`; open while the buyer is on
one of those pages; none when no link stays above the line), and opens an outside link, or a site page the admin
asked to, in a new tab with `rel="noopener noreferrer"` and a spoken "(opens in a new tab)".

## The admin page (PR 3.1)

Admin panel `apps/admin/src/content/site-menus/`, design v7 sections 5 and 6. CMS › Menus (`/content/menus`, read key
`storefront.page.read`) lists the two menus, always both, so it is a plain table, not a super list; on a phone each row
is a card. Left menu opens `/content/menus/left`, Browse menu `/content/menus/browse` (since 3.2; the older
`/content/navigation` leads there). The line at the top links to CMS › Mega menus for
who holds `storefront.mega-menu.read`.

The left menu editor: the items in one column between the fixed rows Browse products and My account, with the Show
more line as a row that is dragged among them (a toggle switches it on and off); the open item's form beside it (Links
to with Change link, Label, Icon, Show to buyers as a toggle, Move up, Move down, Remove, which asks first and then offers Undo); a preview of the
unsaved draft on a computer and a phone (in a dialog below 900px), leaving out what buyers do not get. Save draft,
Publish (with what changes by name, and a warning when no link would be live), Version history with Restore, and in
More actions: Add the usual links and Reset to default. The link dialogs are the mega menus' own, with the page list
read through `storefront/admin/site-menus/link-pages`, so an editor needs no mega menu key. The panel server
(`src/server/bff.ts`) allows the three reads, the draft (60 KiB body) and the publish and restore commands.

## The Browse menu editor (PR 3.2)

`apps/admin/src/content/site-menus/browse-menu-editor.tsx`, design v7 section 7: the same draft, publish, Version
history (with Restore) and Reset to default as the left menu, and the parts both editors share
(`site-menu-parts.tsx`). Buyers get this menu on every page, with the mega menu on or off; the line at the top says
so and links to Mega menus for who may open it.

- **Shortcuts** (at most 8): the buttons at the top of the Browse products panel, links of all four types through the
  mega menus' Add items dialog, each opened in the left menu's link form (Links to, Label, Icon, Show to buyers,
  Move up and down, Remove, which asks first and then offers Undo). The site draws them since 3.3.
- **Categories**: the toggle "All top categories, kept up to date". On, the site shows every top category and the
  chosen ones wait in the draft unused (the card says how many). Off with nothing chosen, the list starts with the
  top categories buyers see now, so the admin does not start from nothing. **Add categories** opens a search of the
  whole tree by name (`catalog/categories`, read once): each category with the path above it and "Not shown" when
  buyers miss it, several ticked at once, any level, one already in the list not offered, at most 30. Added ones
  go to the end and are dragged or moved; subcategories come with their category and are not added on their own.
  An opened category has its own form: the category and its path, how many subcategories come with it, Label
  (empty: its own name and translation), Show to buyers, Move up and down, Remove, which asks
  first and then offers Undo.
- **Preview** (beside the form from 1400px, in a dialog below): the panel as buyers get it from the unsaved draft,
  leaving out shortcuts and categories that are switched off or not live, and drawing the top categories when none
  of the chosen ones is (as `site-menu-public.ts` does).
- **Publish** names what is added, removed or changed (shortcuts and categories), says when "All top categories"
  was switched, and warns when no shortcut would be live or none of the chosen categories is shown. Chosen
  categories that wait behind the automatic list are not named, and an entry with a new id but the same content
  (Reset to default) is no change. When the shortcuts change, it and the preview say buyers get them from the next
  site update (until 3.3).
- **All top categories** can be turned off only once the category tree is read; a failed read shows Try again.
- **Undo** of a removal puts the entry back at its place in the draft as it is then: later changes stay.
- Errors are found by place (`shortcuts[1].label`, `categories.items[0].label`; `categoryId` is shown on the entry),
  and the first wrong entry opens.

The panel server allows the Browse menu's read, draft (60 KiB body), publish and restore, and no longer allows the
older `storefront/admin/navigation` draft, restore and approve (the API routes went in 3.3).

## Shortcuts and phone links on the site (PR 3.3)

Design v7 sections 7 and 9. `apps/web/src/shell/browse-panel.tsx`, read by `browseShortcutsOf` and `leftMenuOf`
(`apps/web/src/storefront/site-menus.ts`).

- **Shortcuts**: exactly the answered `browse.shortcuts`, in order, at most 8, each a site path or an https address
  (checked again), as chips under "Popular & Suggested". None live: the heading and chips are not drawn. A failed or
  malformed read keeps the usual shortcuts (`DEFAULT_BROWSE_SHORTCUTS`: the four the drawer always had, less those
  whose page is not built yet, today Special prices only). A shortcut is named in the buyer's language when the API
  says it carries the page's own name (`ownName`), or the label is the page's English name or the drawer's own name
  for it (Special prices, Best sellers, New this week, Certified products). An outside link, or a page the admin
  asked to, opens in a new tab with `rel="noopener noreferrer"` and a spoken "(opens in a new tab)".
- **More from Mondapac**: on phones and tablets (under 900px, where there is no side menu) the left menu's links end
  the drawer, all of them (Show more is for computers), as rows with their icon. A link whose address is already
  above in the drawer (a shortcut or a top category) or in the bottom bar (`/`, `/search`, `/cart`, `/account`) is
  left out, as is a repeat; nothing left draws no heading. From 900px CSS hides the part, so it is not read out twice
  with the side menu. With the mega menu on or off, the drawer is the same.
- **Admin**: the Shortcuts card, the Browse publish dialog and its preview no longer say "from the next site update"
  (`browse.publish.shortcuts-later` and `browse.preview.shortcuts-later` are gone), and the left menu's phone preview says
  that a link already in the bottom bar or higher in Browse is not shown twice.
- **Removed**: `GET storefront/navigation` (`storefront.view-published-navigation`), the admin navigation routes and
  their use cases (`view-navigation`, `replace-navigation-draft`, `restore-navigation-version`, `approve-navigation`,
  `application/navigation-flow.ts`, the `storefront.site-menu-waiting` refusal), and the navigation part of
  `domain/left-menu.ts` (only `leftMenuTarget` stays, for the conversion). The operational data loader
  (`scripts/ops-data/packs/content.mjs`) saves and publishes the two menus through `storefront/admin/site-menus`.
  `page-flow.ts` keeps its `navigation` switch, which keeps the page routes off the navigation page.

**Deploying.** The site has read `storefront/menus` since 2.2, so nothing that runs reads the removed routes.
Start the API before the site: a new site against an older API gets 404 from `storefront/menus` and shows its usual
left links and the top categories until the API is up.

## Notes for the later PRs

- The upgrade is complete with 3.3. `OPEN_SITE_MENUS` names both menus and `storefront.site-menu-not-open` can no
  longer happen; it stays until the conversion from the navigation page is retired (every Market has stored rows):
  FE-20261223-storefront-menus-retire-navigation-conversion.
- Link ids of a converted menu are by order (`link`, `link-2`, ...); the first write in the new editor stores them.

## Deferred (register: docs/future-enhancements)

Nothing new here. Those of the whole upgrade are in the register already: FE-20261223- `storefront-menus-link-badge`,
`storefront-left-menu-submenu`, `storefront-menus-scheduling-audiences`, `storefront-menus-click-stats`.
