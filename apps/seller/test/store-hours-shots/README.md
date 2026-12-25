# Opening hours, screenshots (not part of CI)

Renders Settings › Store › Opening hours with fixed data (`?s=own|usual|view|errors`) at 1280, 768 and
375 px in light and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> node test/store-hours-shots/run.mjs <out-dir> [name,name]
