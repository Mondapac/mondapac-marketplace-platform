# Screenshots of the seller's setup pages (not part of CI)

Renders the real setup pages with fixture data: the four full-page steps, "Check and send", the
account page, and all of them for a seller whose reviewer asked for changes (sign-up 2.5). Run from
`apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/asked-changes-shots/run.mjs <out-dir>

`SHOTS_ONLY` (a pattern on the names), `SHOTS_WIDTHS` and `SHOTS_LOOKS` (`light`, `dark`, `rtl`) make
a smaller set.
