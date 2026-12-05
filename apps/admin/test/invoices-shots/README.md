# Admin Invoices by order, screenshots (not part of CI)

Renders the real `InvoicesList` with a mocked `/api/` at 1280 and 375 px in light and dark, by order
and as a table. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/invoices-shots/run.mjs <out-dir>

Set `CHROME_PATH` to use an installed Chrome.
