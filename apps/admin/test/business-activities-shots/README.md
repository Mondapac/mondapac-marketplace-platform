# Business activities screenshots (not part of CI)

Renders `BusinessActivitiesView` with a mocked `/api/` and takes the list, the Deactivate dialog
(with a replacement and a reason) and the bulk Delete dialog at 1280, 768 and 375 px in light and
dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/business-activities-shots/run.mjs <out-dir>
