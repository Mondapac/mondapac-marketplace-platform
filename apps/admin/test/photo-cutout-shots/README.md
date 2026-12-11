# Photo studio cutout switch, screenshots (not part of CI)

Renders Settings › Photo studio (the Studio section of phase 3a: on, an edit with a wrong value;
the Cutout engine: off, on, read-only, studio off, the switch-on warning; Re-process all of phase 3b and its confirm dialog; Check a photo of 3g: `check-found`, `check-none`) and the red banner with a mocked `/api/`, at 1280 and 390 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> node test/photo-cutout-shots/run.mjs <out-dir>

`ONLY=<shot>` takes one shot; `WIDTHS` and `SCALE` default to `1280,390` and `1`.
