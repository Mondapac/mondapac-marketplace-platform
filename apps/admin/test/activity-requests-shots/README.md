# Activity change requests screenshots (not part of CI)

Renders the admin Requests queue of business activity changes (`ActivityRequestsList`) with a
mocked `/api/`: the open list, the All view, the Approve and Turn down dialogs and the bulk
Approve dialog, plus the Business activities header with Requests (n), at 1280, 768 and 375 px in
light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> CHROME_PATH=<chrome> node test/activity-requests-shots/run.mjs <out-dir>
