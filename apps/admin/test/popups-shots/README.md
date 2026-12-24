# Popups screenshots (not part of CI)

Renders the Popups list (also with popups turned off), the popup settings, the start window and the editor (new, with errors, unsaved, top bar, draft, live with its Performance card, the Offer
section in each state, the Order card, the live window that ends with the offer, an extended offer, waiting for approval with the approval dialog) and the Preview window,
with a mocked `/api/` at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/popups-shots/run.mjs <out-dir> [name prefix, e.g. offer]

Set `CHROME_PATH` to use an installed Chrome instead of Playwright's own. The Preview window frames
a blank page, or a built page of the buyer site when `SITE_DIST` names its folder.
