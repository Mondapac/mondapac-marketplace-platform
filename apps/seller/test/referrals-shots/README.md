# Refer a seller, screenshots (not part of CI)

Renders the page with a mocked `/api/` (`?s=full|first|closed|off`, and the sign-up page and step 1 of
the setup with an invite code, `?s=sign-up|sign-up-bad|step-1|step-1-bad|step-1-joined`) at 1280, 768 and 375 px in light
and dark. Run from `apps/seller`:

    VITE_PATH=<vite package folder> node test/referrals-shots/run.mjs <out-dir> [name,name]
