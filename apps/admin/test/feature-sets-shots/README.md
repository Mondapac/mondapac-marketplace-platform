# Feature sets page screenshots (not part of CI)

Renders `FeatureSetsView` (`?view=sets`) and `AttributesView` (`?view=attributes`) with a mocked `/api/` and
takes them at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_FROM=<folder with playwright, optional> CHROME=<chrome binary> node test/feature-sets-shots/run.mjs <out-dir>
