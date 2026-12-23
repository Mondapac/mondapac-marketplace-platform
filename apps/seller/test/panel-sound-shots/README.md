# Panel sound screenshots and hidden-tab check (not part of CI)

Renders the real bell of each panel in the real `AppShell`, with a stubbed API (the admin page is in
`apps/admin/test/panel-sound-shots`). Run from `apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/panel-sound-shots/run.mjs <out-dir> [view-prefix]

takes the drawer with its sound settings, the three warning strips and the strip of the orders that
wait for an answer (one, silenced, several, outside business hours, beside a warning), at 1280 and
375 px, light and dark. It then takes the Counter screen on
a tablet both ways and on a phone. A second argument (`order`, `counter`) keeps the views whose name
starts with it.

    VITE_PATH=<vite package folder> CHROMIUM=<chromium binary> \
      node test/panel-sound-shots/hidden-tab.mjs [seconds]

opens the seller bell in Chromium with its normal background limits, hides the tab, lets a new
order arrive `seconds` later (default 90; use 420 to pass Chrome's five-minute limit on hidden
tabs) and prints when the panel asked and when it rang; the order is never answered, so the ring repeats.
