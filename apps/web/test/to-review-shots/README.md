# Buyer reviews v2 phase 5b, screenshots (not part of CI)

Renders the account's To review tab, the one-per-order review form (with stars filled in by a
link), the pending card on Orders, the "How was it?" card of the order page and the reminder
banner, from mock data, at 1280 and 375 px (the storefront has no dark theme). Run from `apps/web`:

    VITE_PATH=<vite package folder> [CHROME_PATH=...] node test/to-review-shots/run.mjs <out-dir>
