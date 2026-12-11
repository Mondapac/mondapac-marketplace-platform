# Product photo enlarged view, screenshots (not part of CI)

Photo studio phase 3f: the product gallery with its Enlarge photo button, the enlarged view fitted,
and zoomed in around a point; 1280 and 390 px, left to right and right to left. Run from `apps/web`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> PHOTOS=<dir> node test/photo-zoom-shots/run.mjs <out-dir>

`PHOTOS` holds `pasta-large.jpg`, `pasta-zoom.jpg`, `oil-…` and `flour-…` (any JPEGs). `ONLY=<shot>`
takes one shot (`gallery`, `open`, `zoomed`); `WIDTHS` defaults to `1280,390`.
