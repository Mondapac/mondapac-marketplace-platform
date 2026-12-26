# Sign-up popup on the buyer site, screenshots (not part of CI)

Walks the real popup through its steps over a mocked API: email, a wrong address, the code, a wrong and a
locked code, "Send a new code", Welcome, a browser somebody logged in on before (`?known`), a page that is
long or right to left, with a phone keyboard (a smaller `visualViewport`) and at 200% zoom. Run from
`apps/web`:

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> SHARP_PATH=<sharp folder> \
      CHROME=/usr/bin/google-chrome node test/sign-up-popup-shots/run.mjs <out-dir> [only shots whose query holds this, e.g. art=]
