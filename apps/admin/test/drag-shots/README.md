# Category tree drag, Undo and Move dialog screenshots (not part of CI)

Renders the real `CategoriesView` with a mocked `/api/` at 375 and 1280 px, light and dark: the drag handle,
a row being dragged with its drop line, the Undo line after a move, the Move dialog with off targets and the
path before and after, the Merge dialog naming both categories, and the "Discard what you wrote?" question.
Images are JPEG (about 100 KB or less). Run from `apps/admin`:

    VITE_PATH=<vite package folder> CHROME_PATH=<chrome> node test/drag-shots/run.mjs <out-dir>
