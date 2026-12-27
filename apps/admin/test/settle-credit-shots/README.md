# Settle store credit screenshots (not part of CI)

Renders the real `SettleCreditDialog` and `BuyerDeletion` against a stub API with fixture wallets at
1280 and 360 px, in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/settle-credit-shots/run.mjs <out-dir>
