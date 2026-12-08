# Admin seller Owner & security tab, screenshots (not part of CI)

Renders the real `OwnerTab` (seller page v2, phase 7): owner masked, owner shown, and a seller
with no owner and a pending invitation, at 1280 and 375 px in light and dark. Run from
`apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/seller-owner-shots/run.mjs <out-dir>
