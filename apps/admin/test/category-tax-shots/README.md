# Category tax screenshots (not part of CI)

A throwaway page that renders `CategoryPage` on its Product rules tab with a mocked `/api/`: the tax
row (follows its parent, a new choice, a department that is not set, read only), its save dialog, its
history, and a move that changes inherited tax, at 1280 and 390 px, light and dark. Run from
`apps/admin` with the vite package folder in `VITE_PATH`, playwright on `NODE_PATH` and a Chrome in
`CHROME_PATH`:

    node test/category-tax-shots/run.mjs <out-dir>
