# Discounts, screenshots (not part of CI)

Renders the Discounts list, the page of one discount and the form with a mocked `/api/`
(`?s=list|empty|page|bundle|waiting|rejected|form|edit`, a form also takes `&type=` and `&new=1` for a new
seller) at 1280, 768 and 375 px in light and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> node test/discounts-shots/run.mjs <out-dir> [name,name]
