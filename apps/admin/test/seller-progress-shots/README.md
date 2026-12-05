# Admin seller page of a seller with nothing submitted, screenshots (not part of CI)

Renders the real `ProgressView` (the seller page for "Details incomplete", "Ready to submit" and
"Outside service area") at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/seller-progress-shots/run.mjs <out-dir>
