# Held money list screenshots (not part of CI)

Renders the real `HeldMoneyList` against a stub API with one row of every reason at 1280, 768 and
375 px in light and dark, plus the filter panel and the release window. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/held-money-shots/run.mjs <out-dir>
