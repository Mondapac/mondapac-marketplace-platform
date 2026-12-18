# Admin settings pages with toggles, screenshots (not part of CI)

Renders the nine settings pages that use `SettingSwitch` with a mocked `/api/` (`?p=<page>`) and
takes, per page, the saved view, the changed view (SaveBar open) and the view after Discard, at
1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/settings-switch-shots/run.mjs <out-dir>
