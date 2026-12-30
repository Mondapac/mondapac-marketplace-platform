# Screenshots of the notice of a missing payout account (not part of CI)

A throwaway page with every form of `PayoutAccountNoticeBanner`, and the Payout account page with it,
at 1280 and 375 px, light and dark. Run from `apps/seller` with the vite package folder in
`VITE_PATH`, playwright on `NODE_PATH` and a Chrome in `CHROME_PATH`:

    node test/payout-account-notice-shots/run.mjs <out-dir>
