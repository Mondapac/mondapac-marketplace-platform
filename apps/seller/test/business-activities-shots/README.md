# Business activities card screenshots (not part of CI)

Renders the real `BusinessActivitiesCard` of the Store profile page (business activities v2 phase 3)
with fixtures: the store's activities with departments, a waiting request, a turned-down one, no
activity, and the "Request a change" dialog, at 1280, 768 and 375 px in light and dark. Run from
`apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> CHROME_PATH=<chrome> \
      node test/business-activities-shots/run.mjs <out-dir>
