# Mega menus screenshots (not part of CI)

Renders CMS › Mega menus (list, editor, Add items, preview, read-only, version history, Shown on), its settings
page and the menu card of the page editor, with a mocked `/api/` at
1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/mega-menus-shots/run.mjs <out-dir>
