# Product photo lightbox, screenshots (not part of CI)

The product page with its lightbox open, over the sample store: desktop, small and low windows,
phone, a phone on its side, zoomed in, one photo, a long name with a special price, and right to
left. Each run also prints where the parts are, so a part outside the screen shows. Run from
`apps/web`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> PHOTOS=<dir> node test/photo-zoom-shots/run.mjs <out-dir>

`PHOTOS` holds `pasta-large.jpg`, `pasta-zoom.jpg`, `oil-…` and `flour-…` (any JPEGs); `NAMES`
takes other names. `SHAPES` gives the size of photos that are not square, as `name:width:height`.
`ONLY=<shot>,<shot>` takes some of the shots.
