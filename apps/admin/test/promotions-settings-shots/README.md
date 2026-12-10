# Promotion rules settings, screenshots (not part of CI)

Renders Settings › Promotion rules with a mocked `/api/` (`?s=whole|seller`) and takes the whole-cart
mode, the per-seller mode with sellers of their own and the unsaved switch to per seller at 1280 and
375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/promotions-settings-shots/run.mjs <out-dir>
