# Admin Orders page, screenshots (not part of CI)

Renders the real `OrdersList` with a mocked `/api/` (a Market of eight orders with seller parts in
every stage) at 1280, 768 and 375 px in light and dark: the groups bar with the Needs action chips,
the Closed chips, All, the Saved filters menu, the filter panel and the Bulk action menu. Run from
`apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/orders-page-shots/run.mjs <out-dir>

`ONLY=<step>` takes one step (`needs`, `all`, `closed`, `saved`, `filter`, `bulk`).
