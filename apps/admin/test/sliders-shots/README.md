# Sliders screenshots (not part of CI)

Renders CMS › Sliders (list with its numbers, editor, Performance tab, Add items, Preview slider, read-only, version history) with a mocked `/api/` at
1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/sliders-shots/run.mjs <out-dir>
