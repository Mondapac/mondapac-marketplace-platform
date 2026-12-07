# Seller Reviews page screenshots (not part of CI)

Renders the seller `Reviews` page (header with Saved replies, the statistics strip and the list)
against a mocked `/api/` in five states (full, arrival share waiting for the minimum, empty, the
Saved replies dialog, the saved-reply picker in the reply box), at 375, 768 and 1280 px in light and
dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/reviews-stats-shots/run.mjs <out-dir>
