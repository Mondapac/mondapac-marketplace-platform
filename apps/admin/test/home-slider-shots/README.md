# Home slider row screenshots (not part of CI)

Renders the home page's Content tab with the Home slider row (4 live slides, none live, failed
read, no slide key) with a mocked `/api/` at 1280 and 375 px in light and dark. Run from
`apps/admin`:

    VITE_PATH=<vite package folder> node test/home-slider-shots/run.mjs <out-dir>
