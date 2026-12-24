# Start a certificate screenshots (not part of CI)

Renders the "Add a certificate" dialog with one type that has no issuer (`one`) and with none
ready (`none`), and the draft form with the issuer request open (`suggest`) and closed (`form`), at
1280, 768 and 375 px in light and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> NODE_PATH=<folder with playwright> CHROME_PATH=<chrome, optional> \
      node test/certificate-start-shots/run.mjs <out-dir>
