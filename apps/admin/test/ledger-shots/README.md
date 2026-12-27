# Ledger page screenshots (not part of CI)

Renders the real `MarketLedgerList` (accounting plan 2.3) against a stub API with fixture rows, one
of them of an unknown kind, at 1280, 768 and 375 px in light and dark: the list as it opens, the
filter panel, all dates, and the state that asks for dates. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/ledger-shots/run.mjs <out-dir>
