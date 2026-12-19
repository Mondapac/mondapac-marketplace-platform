# Business activity page screenshots (not part of CI)

Renders `ActivityPage` with a mocked `/api/`: a saved activity, the same page after a category is
unticked (the save bar says what the removal costs), and a new activity (the Review checklist card is also cut out on its own; `VIEWS=page` limits the views), at 1280 and 375 px in light
and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/business-activity-page-shots/run.mjs <out-dir>
