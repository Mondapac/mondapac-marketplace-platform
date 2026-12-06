# Admin notification drawer screenshots (not part of CI)

Renders the real `AdminNotifications` bell with a stubbed API: two seller review alerts (a
burst and arrival problems) and an older held review, drawer open, at 1280 and 375 px in light
and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/notifications-shots/run.mjs <out-dir>
