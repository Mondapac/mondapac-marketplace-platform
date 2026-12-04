# Admin Fleet board, screenshots (not part of CI)

Renders the real `FleetBoardView` with a mocked `/api/` (four fleets: one healthy, one with a problem
and no news, one switched off, one with no deliveries) at 1280 and 375 px in light and dark: Today,
Last 7 days and a failed load. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/fleet-board-shots/run.mjs <out-dir>
