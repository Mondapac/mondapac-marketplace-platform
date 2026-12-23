# Slider module screenshots (not part of CI)

The home page's Content tab with sliders in its rows (live, unpublished changes, draft, switched off),
the picker and the Publish dialog, with a mocked `/api/`, at 1280 and 375 px in light and dark. Run from
`apps/admin`:

    VITE_PATH=<vite package folder> node test/slider-module-shots/run.mjs <out-dir>
