# Extra categories screenshots (not part of CI)

Renders the seller page card "Extra categories" (`ExtraCategoriesCard`, business activities v2
phase 4) with a mocked `/api/`: the list (one live, one ended), the empty card, the Add dialog
filled in, the cap refusal in the dialog and the Remove confirm, at 1280, 768 and 375 px in light
and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> CHROME_PATH=<chrome> node test/extra-categories-shots/run.mjs <out-dir>
