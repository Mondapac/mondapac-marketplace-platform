# Buyer reviews settings, screenshots (not part of CI)

Renders Settings › Buyer reviews with a mocked `/api/` (`?s=manage|stop|read`) and takes each tab,
the emergency stop dialog, the stop banner and the read-only view at 1280 and 375 px in light and
dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/reviews-settings-shots/run.mjs <out-dir>
