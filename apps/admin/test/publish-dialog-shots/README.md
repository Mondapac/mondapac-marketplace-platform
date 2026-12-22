# Publish dialog screenshots (not part of CI)

Renders the page editor's Publish dialog (page editor 1.2): what changes for buyers, the page's
showcases with their ticks, the note without the showcase publish key, and a refusal that names a
showcase, with a mocked `/api/` at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/publish-dialog-shots/run.mjs <out-dir>
