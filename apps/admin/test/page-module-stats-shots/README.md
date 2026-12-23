# Page module stats screenshots (not part of CI)

Renders the Content tab's module rows with views and clicks (normal, large numbers, no stats key,
failed read, page never published) with a mocked `/api/` at 1280 and 375 px in light and dark.
Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/page-module-stats-shots/run.mjs <out-dir>
