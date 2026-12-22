# Showcases screenshots (not part of CI)

Renders the Showcases list (default, empty, with a selection, a row menu), the Publish dialog (with a
blocking check and warnings), the bulk dialog result and the New showcase dialog with a mocked
`/api/` at 1280 and 390 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/showcases-shots/run.mjs <out-dir>
