# Money checks screenshots (not part of CI)

Renders the real `MoneyChecksView` and `DifferenceDetailView` against a stub API with fixture
differences at 1280, 768 and 375 px in light and dark, plus the close dialog. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/money-checks-shots/run.mjs <out-dir>
