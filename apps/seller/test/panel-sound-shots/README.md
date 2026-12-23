# Panel sound screenshots and hidden-tab check (not part of CI)

Renders the real bell of each panel in the real `AppShell`, with a stubbed API (the admin page is in
`apps/admin/test/panel-sound-shots`). Run from `apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/panel-sound-shots/run.mjs <out-dir>

takes the drawer with its sound settings and the three warning strips, at 1280 and 375 px, light
and dark.

    VITE_PATH=<vite package folder> CHROMIUM=<chromium binary> \
      node test/panel-sound-shots/hidden-tab.mjs [seconds]

opens the seller bell in Chromium with its normal background limits, hides the tab, lets a new
order arrive `seconds` later (default 90; use 420 to pass Chrome's five-minute limit on hidden
tabs) and prints when the panel asked and when it rang.
