# Review checklist ticks screenshots (not part of CI)

Business activities v2, phase 5: the review checklist ticks in a seller application's Decision card
and in a seller's first Offer review, with one item ticked, at 1280 and 375 px in light and dark,
with a mocked `/api/`. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/review-checklist-ticks-shots/run.mjs <out-dir>
