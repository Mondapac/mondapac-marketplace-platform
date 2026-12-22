# Category tree page screenshots (not part of CI)

Renders the real `CategoriesView` with a mocked `/api/` at 375 and 1280 px, light and dark: the summary,
the More menu, the Import and export menu, the row menu and the To finish box. Run from `apps/admin`:

    VITE_PATH=<vite package folder> CHROME_PATH=<chrome> node test/tree-shots/run.mjs <out-dir>
