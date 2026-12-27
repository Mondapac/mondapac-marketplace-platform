# Screenshots of the GST status page (not part of CI)

A throwaway page that renders `GstStatus`: each state of the status and of the last report, the form
and the question before a report is taken back, at 1280 and 375 px, light and dark. Run from
`apps/seller` with the vite package folder in `VITE_PATH`, playwright on `NODE_PATH` and a Chrome in
`CHROME_PATH`:

    node test/gst-status-shots/run.mjs <out-dir>
