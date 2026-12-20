# Seller Brand field screenshots (not part of CI)

Renders the seller product form's attributes card with the Brand field (brands v2 phase 4) and a
mocked `/api/catalog/seller/brand-picker`, at 375 and 1280 px in light and dark: a brand of the
list, another spelling that will be linked, a text not in the list, the open list, and a brand
found by another spelling. The panel shell is not drawn. Run from `apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      CHROME_PATH=<chrome binary> node test/brand-picker-shots/run.mjs <out-dir>
