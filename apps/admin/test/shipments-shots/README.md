# Admin Shipments courier tabs, screenshots (not part of CI)

Renders the real `ShipmentsList` with a mocked `/api/` (14 courier parts over the six tabs) at 1280
and 375 px in light and dark: the first non-empty tab, Problems, On the way and the filter panel.
Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/shipments-shots/run.mjs <out-dir>
