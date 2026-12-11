# Photo needs attention, screenshots (not part of CI)

Photo studio phase 3d: the admin Work queue (Review tab) with the «Photo needs attention» row, and
the Products list it opens with the photo filter chip, and the filter panel. 1280 and 390 px in
light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> [PHOTO=<a jpeg>] node test/photo-attention-shots/run.mjs <out-dir>

`ONLY=<shot>` takes one shot (`queue`, `products`, `filter`); `WIDTHS` defaults to `1280,390`.
