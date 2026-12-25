# Campaigns, screenshots (not part of CI)

Renders the Campaigns list and the page of one campaign with a mocked `/api/`
(`?s=list|empty|open|joined|out`) at 1280, 768 and 375 px in light and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> node test/campaigns-shots/run.mjs <out-dir> [name,name]
