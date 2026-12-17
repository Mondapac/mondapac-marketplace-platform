# Site logo in the buyer site header and footer, screenshots (not part of CI)

Renders the real Header and Footer with no logo, a main logo, a main logo with a phone mark and a
separate footer logo (`?s=none|main|mark`), at 1280 and 390 px, with the logo pictures served by the
runner. Run from `apps/web`:

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> SHARP_PATH=<sharp folder> \
      CHROME=/usr/bin/google-chrome node test/site-logo-shots/run.mjs <out-dir>
