# Integrity screenshots (not part of CI)

Renders the real `IntegrityView` against a stub API with fixture checks: the page in a good and a bad
state, with a check asked for and before the first one, one check, the filter panel and the Export
dialog, at 1280 and 375 px in light and dark, and a right-to-left page. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/audit-integrity-shots/run.mjs <out-dir>
