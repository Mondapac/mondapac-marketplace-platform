# Import photo step, screenshots (not part of CI)

Renders the photo step of Products › Import (photo studio 3h) with a mocked `/api/`, at 1280 and 390 px in light and dark: `missing` (some names without a picture), `all` (every name has one), `sending` (the queue is running, Import held), `paused` (server did not answer), `closed`, `problems` (refused and not-named pictures), `zip-error`. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> node test/import-photo-shots/run.mjs <out-dir>

`ONLY=<shot>`, `WIDTHS`, `SCALE` as in photo-cutout-shots.
