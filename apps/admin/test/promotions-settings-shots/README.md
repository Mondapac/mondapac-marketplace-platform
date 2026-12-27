# Promotion rules settings, screenshots (not part of CI)

Renders Settings › Promotion rules with a mocked `/api/` (`?s=whole|seller|read`) and takes the whole-cart
mode, the per-seller mode with sellers of their own, the unsaved switch to per seller, the page of an
admin who may only look and the dialogs of the limits, at 1280 and 375 px in light and dark (a second
argument names the pictures to take, comma separated). Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/promotions-settings-shots/run.mjs <out-dir>
