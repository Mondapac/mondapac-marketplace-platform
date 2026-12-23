# Popups screenshots (not part of CI)

Renders the Popups list, the editor (new, draft, live with its Performance card,
waiting for approval with the approval dialog)
with a mocked `/api/` at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/popups-shots/run.mjs <out-dir>

`SHOT=editor-performance` renders that one view only. `CHROME_PATH` names the browser. The Preview
window frames a blank page, or a built page of the buyer site when `SITE_DIST` names its folder.
