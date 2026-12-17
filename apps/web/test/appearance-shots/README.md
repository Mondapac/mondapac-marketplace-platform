# Appearance look on the buyer site, screenshots (not part of CI)

Renders the real Header and Personalization palette picker with a mock `GET storefront/appearance`
answer: `default` (today's look) and `custom` (admin palette P1 as default, Sharp corners, larger text),
at 1280 and 390 px. Run from `apps/web` (paths as in `test/site-logo-shots`):

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> SHARP_PATH=<sharp folder> \
      CHROME=/usr/bin/google-chrome node test/appearance-shots/run.mjs <out-dir>
