# Blog post editor screenshots (not part of CI)

Renders the real New post dialog and `PostEditor` (blog upgrade PR 3.1) against a stub API with a
fixture post, at 1280 and 375 px in light and dark: the dialog, the editor, the tag list with
Create tag, the similar-tag warning, the SEO tab, the phone Post pane, and a fresh post laid out
from the Recipe template. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/blog-editor-shots/run.mjs <out-dir>

PR 3.3 adds `SHOTS=saved,typing,failed,conflict,fix,offline,restore,review,links,history` (also at
820 px, a tablet): the autosave states
of sample 6b on the person's own draft (`?auto&put=ok|fail|conflict|invalid|offline`), the browser copy
offered back on open, Before review with the word count, and the Links and History tabs.
