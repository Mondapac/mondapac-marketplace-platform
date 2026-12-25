# Customer groups, screenshots (not part of CI)

Renders Customers › Customer groups, a group with conditions and the New group and Edit group
dialogs with a mocked `/api/` (`?s=list|page`) at 1280, 768 and 375 px in light and dark. Run from
`apps/admin`:

    VITE_PATH=<vite package folder> node test/customer-groups-shots/run.mjs <out-dir>
