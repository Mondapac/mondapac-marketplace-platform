# Allergens handled on site screenshots (not part of CI)

Renders the Store profile card "Allergens handled on site" (diet and allergen plan DA3) with
fixtures, nothing ticked and three allergens saved, at 375, 768 and 1280 px in light and dark.
Run from `apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/handled-allergens-shots/run.mjs <out-dir>
