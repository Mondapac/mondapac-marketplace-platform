# Allergen starting point section screenshots (not part of CI)

A throwaway page that renders `CategoryAllergenPresetSection` with a mocked `/api/`: edit, read-only and
error cases at 1280 and 390 px, light and dark. Run from `apps/admin` with the vite package folder
in `VITE_PATH`, playwright on `NODE_PATH` and a Chrome in `CHROME_PATH`:

    node test/allergen-preset-shots/run.mjs <out-dir>
