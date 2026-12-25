# The kit in every panel language, screenshots (not part of CI)

Draws the shared parts on one page in English, Persian, Arabic, Hindi, Russian, Greek, Chinese,
Japanese and Korean, at 375, 768 and 1280 px, light and dark, with the sign-in page, a side panel and
a toast. It prints the fonts each page downloaded and fails when a page scrolls sideways.
Run from `packages/ui`:

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> CHROME=/usr/bin/google-chrome \
      node test/direction-shots/run.mjs <out-dir>

`ONLY=en-` takes only the English pictures, for a comparison with another branch.
