# Brand field of the Products filter, screenshots (not part of CI)

Brands upgrade 4.3: the Brand field with its fixed choices, a typed search, a picked brand, the list
opened from an unlinked name, and View products in the Unlinked names row menu. 1280 and 375 px in
light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> [CHROME_PATH=<chrome>] node test/products-brand-filter-shots/run.mjs <out-dir>

`ONLY=<shot>` takes one shot (`filter`, `typed`, `picked`, `name`, `unlinked`).
