# Shop tile background, screenshots (not part of CI)

Photo studio phase 3j: product tiles with a studio photo, with the Market's studio background on
(`data-tile-bg` and `--sf-tile-bg` on `<html>`, as the layout sets them) and off; 1280 and 390 px.
Run from `apps/web`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> PHOTO=<square studio jpg> [BG=FAF7F2] node test/tile-shots/run.mjs <out-dir>
