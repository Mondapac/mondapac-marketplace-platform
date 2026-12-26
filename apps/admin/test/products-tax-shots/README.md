# Tax against the category in Products, screenshots (not part of CI)

Tax section PR 1.5: the list opened from Tax settings with the two tax columns, the filter, the Bulk
action menu and the two dialogs. PR 1.6 adds the three steps of "Correct tax". 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> [CHROME_PATH=<chrome>] node test/products-tax-shots/run.mjs <out-dir>

`ONLY=<shot>[,<shot>]` takes these shots (`correct`, `correct-summary`, `correct-progress`, `list`, `filter`, `menu`, `all`, `accept`, `accept-error`, `reopen`).
