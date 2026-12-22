# Footer page screenshots (not part of CI)

Renders CMS › Footer (editor, preview modal, read-only, unsaved change, version history) with a mocked `/api/` at
1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/footer-shots/run.mjs <out-dir>
