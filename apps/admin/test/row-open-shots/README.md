# Admin rows that open directly, screenshots (not part of CI)

Builds the `product-tags-shots` (Products list, `?s=column`) and `lists-shots` (Tags list, `?list=tags`)
harnesses, then shoots the row at rest, with the mouse over it, and with keyboard focus on the name link,
at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> node test/row-open-shots/run.mjs <out-dir>
