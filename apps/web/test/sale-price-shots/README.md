# Sale price on the site, screenshots (marketing PR 2.5; not part of CI)

Renders search cards, the product page a guest's cart and a signed-in buyer's
cart with a gift with purchase (PR 2.3, its three states) or a near-expiry line (PR 2.4) from mock API answers, at 1280 and 375 px
and right to left (the storefront has no dark theme). Run from `apps/web`:

    VITE_PATH=<vite package folder> [CHROME_PATH=...] node test/sale-price-shots/run.mjs <out-dir>
