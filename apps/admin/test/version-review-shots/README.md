# Product version review photos, screenshots (not part of CI)

Renders the admin product version review with the photo studio part of phase 3c (status in
words, quality chips, Compare) and the Compare dialog, at 1280 and 390 px in light and dark. The
photos come from a folder of samples (`<name>-original.jpg`, `<name>-studio.jpg` for flour, oil and
pasta). Run from `apps/admin`:

    PHOTOS=<samples> VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> node test/version-review-shots/run.mjs <out-dir>

`ONLY=<shot>` takes one shot; `WIDTHS` defaults to `1280,390`.

`ONLY=tax` shows a product whose tax category differs from its category's (tax PR 1.4).
