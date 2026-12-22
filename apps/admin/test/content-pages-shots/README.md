# Content pages screenshots (not part of CI)

Renders the Pages super list (all states, mocked list, counts and saved-filter routes) and the New page form with a mocked `/api/` at 1280, 768 and
375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/content-pages-shots/run.mjs <out-dir>
