# Blog tags page screenshots (not part of CI)

Renders the real Blog › Tags tab (`TaxonomyView` with `TagsTab`, blog upgrade PR 2.2) against a
stub API with 61 tags, at 1280 and 375 px in light and dark: the super list, two rows ticked, the
Merge dialog, the bulk Delete with skipped tags, the side panel, a new tag with the similar-name
warning, Hide with Undo and the filter panel. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/blog-tags-shots/run.mjs <out-dir>

It needs `playwright` resolvable (NODE_PATH) and a Chrome (`CHROME_PATH`, else Playwright's own).
