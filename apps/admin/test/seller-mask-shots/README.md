# Admin seller Business details tab (masked, shown, pending), screenshots (not part of CI)

Renders the real `ReviewView` (the seller page for "Details incomplete", "Ready to submit" and
"Outside service area") at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/seller-mask-shots/run.mjs <out-dir>
