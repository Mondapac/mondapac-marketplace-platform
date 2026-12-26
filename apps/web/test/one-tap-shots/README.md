# Google One Tap on the buyer site, screenshots (not part of CI)

The window after a press in Google's own window (guest sign-up PR 4.1c), the cookie bar and the cookie settings with
the fourth choice, over a mocked API and a stand-in for Google. Run from `apps/web`:

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> SHARP_PATH=<sharp folder> \
      CHROME=/usr/bin/google-chrome node test/one-tap-shots/run.mjs <out-dir>
