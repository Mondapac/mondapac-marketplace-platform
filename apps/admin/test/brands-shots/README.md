# Brands page screenshots (not part of CI)

Renders `BrandsView` with a mocked `/api/` and takes the Brands list (Active and Proposed views) at
1280, 768 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/brands-shots/run.mjs <out-dir>

The brand page (brands v2 phase 2): after the build above, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/page-shots.mjs <out-dir>

for a live brand with pictures, a proposal and a new brand.
