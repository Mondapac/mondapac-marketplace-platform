# Promotions list and page, screenshots (not part of CI)

Renders Marketing › Promotions and the page of one promotion with a mocked `/api/`
(`?s=list|viewer|empty|page|seller|campaign|activity|rejected`) and the promotions of the review
queue (`?s=reviews|reviews-empty|reviews-decided`) at 1280, 768 and 375 px in light and dark.
Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/promotions-shots/run.mjs <out-dir>
