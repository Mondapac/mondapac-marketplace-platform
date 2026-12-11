# Photos section, background removal (screenshots, not part of CI)

Renders the Photos section of the seller product form with the month's background removal (photo
studio phase 2d) from mocked answers (`?s=manual|warning|reached|requested`, and `forced`: an Original forced by Mondapac, photo studio 3c) at 1280 and 375 px in
light and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> PHOTO=<a JPEG> node test/photo-quota-shots/run.mjs <out-dir>
