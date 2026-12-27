# Stripe events screenshots (not part of CI)

Renders the real `EventsList` and `EventDetailView` against a stub API with fixture events at 1280,
768 and 375 px in light and dark, plus the Run again dialog. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/stripe-events-shots/run.mjs <out-dir>
