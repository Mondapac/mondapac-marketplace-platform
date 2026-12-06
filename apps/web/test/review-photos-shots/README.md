# Buyer reviews v2 phase 6, screenshots (not part of CI)

Renders the product page reviews with photos (the strip, "With photos", photos on a review, the
large viewer) and the review form's photo part from mock data, at 1280 and 375 px. The harness
serves made-up JPEG photos for every photo URL; the form picks a real file, so the browser's own
shrinking runs. Run from `apps/web`:

    VITE_PATH=<vite package folder> SHARP_PATH=<sharp package folder> \
      node test/review-photos-shots/run.mjs <out-dir>
