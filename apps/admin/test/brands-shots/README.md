# Brands page screenshots (not part of CI)

Renders `BrandsView` with a mocked `/api/` and takes the Brands list (Active and Proposed views) at
1280, 768 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/brands-shots/run.mjs <out-dir>

The brand page (brands v2 phase 2): after the build above, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/page-shots.mjs <out-dir>

for a live brand with pictures, a proposal and a new brand.

Brands v2 phase 3 (Unlinked names, Duplicates with logos, a brand made from a typed name, the Link
dialog): after the build, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/phase3-shots.mjs <out-dir>

Brands upgrade PR 1.1 (list logos and quick chips, the brand page's tabs and summary column, a save
with a mistake, the phone menus, Merge into… with the shared brand picker, Duplicates): after the
build, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/upgrade-shots.mjs <out-dir>

Brands upgrade PR 3.2 (the Translations tab and its editor, Search (SEO), the point of the header
picture, the list's Translations column and «Missing text in» filter): after the build, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/texts-shots.mjs <out-dir>

Brands upgrade PR 2.5 (the merge dialog with «What happens», the toast with Undo, a merged and an
archived brand's page, the Undo, Archive and Restore dialogs): after the build, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/undo-shots.mjs <out-dir>

Brands upgrade PR 4.2 (a proposal's Similar brands card, «Use this brand…», Turn down with its ready
reasons, the Similar column on Proposed): after the build, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/similar-shots.mjs <out-dir>

What the Brands upgrade's design left (a refused Restore that offers the merge, the Spellings tab
with products and similar unlinked names, an archived brand's spellings, a proposal's product
count): after the build, run

    CHROME_PATH=<chrome binary, optional> node test/brands-shots/gaps-shots.mjs <out-dir>
