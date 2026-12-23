# Convert to slider screenshots (not part of CI)

A page's Content tab with a Tiles row: its More menu (Convert to slider), the dialog, and the dialog after
a conversion in which one card lost its link (an outside address), with a mocked `/api/`, at 1280 and
375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/convert-slider-shots/run.mjs <out-dir>
