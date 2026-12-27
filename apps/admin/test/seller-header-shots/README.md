# Admin seller page header screenshots (not part of CI)

Renders the admin `SellerHeader` (seller page v2, phase 1): an approved, a suspended and a rejected seller
(with the "Allow one more application" dialog), and the approved header with the "More actions" menu open, at 1280 and 375 px in light and dark. The panel
shell is not drawn. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/seller-header-shots/run.mjs <out-dir>
