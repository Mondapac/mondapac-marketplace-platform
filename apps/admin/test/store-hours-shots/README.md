# Stores' opening hours in the admin panel, screenshots (not part of CI)

Renders the stores' own hours on Settings › Orders › Order acceptance (saved, wrong values, the
question before the switch goes on) and the "Opening hours" card of the seller page in its states, at
1280, 768 and 375 px in light and dark. Fails when a page is wider than its window or logs an error.
Run from `apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/store-hours-shots/run.mjs <out-dir>
