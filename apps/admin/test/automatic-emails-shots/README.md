# Automatic emails page, screenshots (not part of CI)

Renders Marketing › Automatic emails with a mocked `/api/` (`?s=live|off|viewer`) at 1280 and
375 px in light and dark. Run from `apps/admin` (`CHROME_PATH` names an installed browser):

    VITE_PATH=<vite package folder> node test/automatic-emails-shots/run.mjs <out-dir> [name,name]
