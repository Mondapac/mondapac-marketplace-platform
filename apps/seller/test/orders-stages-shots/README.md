# Orders stages screenshots (not part of CI)

A throwaway page that renders the seller `SellerOrders` (Table and Board) with mocked orders in
every accept-flow stage and a mocked `/api/`, and takes screenshots at 1280, 1024 and 375 px in
light and dark. Run from `apps/seller`:

    VITE_PATH=<path to the vite package> PLAYWRIGHT_PATH=<path to playwright> \
      node test/orders-stages-shots/run.mjs <out-dir>
