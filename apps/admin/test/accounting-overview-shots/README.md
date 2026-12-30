# Accounting Overview screenshots (not part of CI)

Renders the real `AccountingOverview` from fixtures: full, quiet, failed and loading, at 1280 and
375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/accounting-overview-shots/run.mjs <out-dir>
