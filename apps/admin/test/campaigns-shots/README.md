# Campaigns, screenshots (not part of CI)

Renders Marketing › Campaigns, the page and form of a campaign and the marketing calendar with a
mocked `/api/` (`?s=list|viewer|empty|page|results-off|results-few|
results-none|results-failed|draft|local|ended|form|edit|calendar`) at 1280, 768 and 375 px
in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/campaigns-shots/run.mjs <out-dir>
