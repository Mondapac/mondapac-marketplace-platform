# Admin Delivery costs list, screenshots (not part of CI)

Renders the real `DeliveryCostsList` with a mocked `/api/` (12 deliveries over the five tabs, with
fallback fleets, a loss and a Cost over cap row) at 1280 and 375 px in light and dark: the first
non-empty tab, All, the "costs not available" state and the filter panel. The Report tab is rendered
from `report.fixture.ts`: full, chart as a table with the Store breakdown, empty, older deliveries
being added, invoices confirmed, error and loading; the full one also at 768 px. `ONLY=report` keeps to the steps whose
name starts with it. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/delivery-costs-shots/run.mjs <out-dir>
