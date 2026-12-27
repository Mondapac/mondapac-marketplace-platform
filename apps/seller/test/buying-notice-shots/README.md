# Screenshots of the notice "Buyers can't buy from your store" (not part of CI)

A throwaway page with every form of `BuyingNoticeBanner` and `RegistrationWarningBanner`, at 1280 and 375 px, light and dark. Run
from `apps/seller` with the vite package folder in `VITE_PATH`, playwright on `NODE_PATH` and a
Chrome in `CHROME_PATH`:

    node test/buying-notice-shots/run.mjs <out-dir>
