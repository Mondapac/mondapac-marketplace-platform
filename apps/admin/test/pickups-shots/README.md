# Admin Pickups list, screenshots (not part of CI)

Renders the real `ShipmentsList` with `scope="pickups"` and a mocked `/api/` (pickup parts over the
four tabs) at 1280 and 375 px in light and dark: the first non-empty tab (Waiting for collection),
Not collected, All and the filter panel. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/pickups-shots/run.mjs <out-dir>
