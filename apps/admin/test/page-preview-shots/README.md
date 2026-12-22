# Page preview screenshots (not part of CI)

The page editor's Preview (page editor PR 1.1): the header with Preview beside Publish, the window
at Desktop, Tablet and Phone, Draft and Published, the admin on a phone and a refusal, in light and
dark, plus the buyer site's preview page on its own (strip, phone, spent link). The buyer site must
run at `http://storefront.localhost:3003` with `PAGE_PREVIEW_FRAME_ORIGINS=AU=http://admin.localhost:3002`
over an API (or a stand-in) that answers `POST search/page-preview`; this harness serves the panel
side at `http://admin.localhost:3002` with a mocked `/api/`. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/page-preview-shots/run.mjs <out-dir>
