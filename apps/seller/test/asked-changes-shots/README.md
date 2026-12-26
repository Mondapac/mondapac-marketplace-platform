# Screenshots of "what to change" (not part of CI)

Renders the real setup pages of a seller whose reviewer asked for changes (sign-up 2.5), with fixture
data: the list on the account page, the fields opened from it and "Check and send". Run from
`apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/asked-changes-shots/run.mjs <out-dir>
