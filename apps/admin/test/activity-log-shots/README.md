# Activity screenshots (not part of CI)

Renders the real `ActivityView` against a stub API with fixture records: the list, its filter panel,
a selection, its menu and the Export dialog, one record, and a record that was not found, at 1280 and 375 px in light and dark, and a
right-to-left page. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/activity-log-shots/run.mjs <out-dir>
