# Storefront Appearance (site logo), screenshots (not part of CI)

Renders Settings › Storefront › Appearance with a mocked `/api/` and sample logo pictures and takes
the empty tab, a tab with logos, the footer error, a refused file and a conflict at 1280 and 390 px.
Run from `apps/admin`:

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> CHROME=/usr/bin/google-chrome \
      node test/appearance-shots/run.mjs <out-dir>
