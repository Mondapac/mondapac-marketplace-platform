# Admin Delivery costs list, screenshots (not part of CI)

Renders the real `DeliveryCostsList` with a mocked `/api/` (12 deliveries over the five tabs, with
fallback fleets, a loss and a Cost over cap row) at 1280 and 375 px in light and dark: the first
non-empty tab, All, the "costs not available" state and the filter panel. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/delivery-costs-shots/run.mjs <out-dir>
