# Page editor header and module rows screenshots (not part of CI)

Renders the Content tab (system home page, campaign page with its More menu, a legal page with a
long title) with every module type at 1280, 768 and 375 px in light and dark, and prints whether
any view scrolls sideways. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/page-editor-header-shots/run.mjs <out-dir>
