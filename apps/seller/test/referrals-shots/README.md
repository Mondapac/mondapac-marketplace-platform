# Refer a seller, screenshots (not part of CI)

Renders the page with a mocked `/api/` (`?s=full|first|closed|off`) at 1280, 768 and 375 px in light
and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> node test/referrals-shots/run.mjs <out-dir> [name,name]
