# Blog categories page screenshots (not part of CI)

Renders the real Blog › Categories tab (`TaxonomyView`, blog upgrade PR 2.1) against a stub API
with a two-level tree, at 1280 and 375 px in light and dark: the list, a drag under way, the row
toggle with Undo, the side panel (Details and Search tabs), Move under…, Merge into…, Archive with
subcategories, the Merged chip and the leave question. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/blog-categories-shots/run.mjs <out-dir>

It needs `playwright` resolvable (NODE_PATH) and a Chrome (`CHROME_PATH`, else Playwright's own).
