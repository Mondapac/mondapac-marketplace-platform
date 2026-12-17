# Storefront SEO tab, screenshots (not part of CI)

Renders Settings › Storefront › SEO with a mocked `/api/` and sample pictures and takes the tab with
the code defaults, a filled tab (with the phase 3 protected cards), the launch check dialog, invalid
protected fields, a refused file and a conflict at 1280 and 390 px, as WebP. Run from
`apps/admin`:

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> CHROME=/usr/bin/google-chrome \
      node test/seo-shots/run.mjs <out-dir>
