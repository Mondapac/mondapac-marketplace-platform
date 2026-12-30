# Month end screenshots (not part of CI)

Renders the real `MonthEndListView` and `MonthEndDetailView` with fixture months at 1280, 768 and 375 px
in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/month-end-shots/run.mjs <out-dir>
