# Site menus screenshots (not part of CI)

Renders CMS › Menus (the list), the left menu editor (items, an outside link, Add items, the preview with Show
more, Publish, Version history, read-only) and the Browse menu editor (shortcuts, chosen categories, a category's
form, All top categories, Add categories, the preview, Publish, read-only) with a mocked `/api/` at 1280 and 375 px in light and dark. Run from
`apps/admin`:

    VITE_PATH=<vite package folder> node test/site-menus-shots/run.mjs <out-dir>
