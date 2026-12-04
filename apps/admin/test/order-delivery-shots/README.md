# Admin order page delivery section, screenshots (not part of CI)

Renders the real `OrderDetail` with a three-part order: a failed Uber Direct delivery with a
fallback cost (opens by itself), a delivery on the way (collapsed), and a pickup (no section), then
the same page opened at `#part-2` and with the courier hidden for the admin's role. 1280, 768 and
375 px, light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/order-delivery-shots/run.mjs <out-dir>

`ONLY=<step>` takes one step (`collapsed-and-problem`, `opened-by-link`, `hidden-for-role`).
