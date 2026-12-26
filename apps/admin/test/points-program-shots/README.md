# Points program page, screenshots (not part of CI)

Renders Marketing › Points program and its dialogs with a mocked `/api/`
(`?s=earning|first|rewards|first-rewards|worse|smaller|refused|scheduled|viewer|members|member|report|customers`) at 1280, 768 and 375 px in
light and dark. Run from `apps/admin` (`CHROME_PATH` names an installed browser):

    VITE_PATH=<vite package folder> node test/points-program-shots/run.mjs <out-dir> [name,name]
