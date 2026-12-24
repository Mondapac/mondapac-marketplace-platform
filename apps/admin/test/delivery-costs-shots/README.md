# Admin Delivery costs list, screenshots (not part of CI)

Renders the real `DeliveryCostsList` with a mocked `/api/` (9 deliveries over the six tabs, with
losses, Cost over cap rows and every reason for a missing cost) at 1280 and 375 px in light and dark: the first
non-empty tab, All, Loss, a link from the report, the two states without the costs key and the filter
panel. The report (Analytics > Delivery costs, here without the panel's menu) is rendered
from `report.fixture.ts`: full, chart as a table with the Store breakdown, empty, older deliveries
being added, invoices confirmed, error and loading; the full one also at 768 px. `ONLY=report` keeps to the steps whose
name starts with it. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/delivery-costs-shots/run.mjs <out-dir>
