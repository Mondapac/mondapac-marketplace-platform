# Showcases screenshots (not part of CI)

Renders the Showcases list (default, empty, with a selection, a row menu), the Publish dialog (with a
blocking check and warnings), the bulk dialog result and the New showcase dialog with a mocked
`/api/` at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/showcases-shots/run.mjs <out-dir>

Phase 5 adds the list's Views and Clicks columns and the `performance` shot (the Performance card
of a live showcase). `SHOTS=list,performance` takes only the shots named.
