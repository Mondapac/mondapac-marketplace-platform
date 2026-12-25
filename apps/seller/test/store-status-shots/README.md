# Store status, screenshots (not part of CI)

Renders the store status in the top bar and on the Counter screen with fixed data, at 1280, 768 and
375 px in light and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> node test/store-status-shots/run.mjs <out-dir> [name,name]
