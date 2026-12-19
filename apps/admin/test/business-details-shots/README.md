# Business details page screenshots (not part of CI)

Renders Settings › General › Business details (empty, filled, unsaved change with an error,
read-only) with a mocked `/api/` at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/business-details-shots/run.mjs <out-dir>
