# Buyer assistant stage 3, screenshots (not part of CI)

Renders the widget with the camera button, the list read from a photo ("This is how I read your
list", with "not sure" lines) and a photo with no list, at 1280 and 375 px. The photo calls are
stubbed. Run from `apps/web`:

    VITE_PATH=<vite package folder> node test/list-photo-shots/run.mjs <out-dir>
