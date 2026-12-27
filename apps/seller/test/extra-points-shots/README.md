# Extra points, screenshots (not part of CI)

Renders the page with a mocked `/api/` (`?s=off|on|closed`) at 1280, 768 and 375 px in light and dark. Run from
`apps/seller`:

    VITE_PATH=<vite package folder> node test/extra-points-shots/run.mjs <out-dir> [name,name]
