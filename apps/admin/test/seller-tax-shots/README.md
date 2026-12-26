# Seller GST card screenshots (not part of CI)

A throwaway page that renders `TaxRegistrationCard` with a mocked `/api/`: each state of the answer,
the history, and the dialogs up to the two-step code, at 1440 and 390 px, light and dark. Run from
`apps/admin` with the vite package folder in `VITE_PATH`, playwright on `NODE_PATH` and a Chrome in
`CHROME_PATH`:

    node test/seller-tax-shots/run.mjs <out-dir> [case]
