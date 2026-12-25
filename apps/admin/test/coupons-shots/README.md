# Coupons page and card, screenshots (not part of CI)

Renders Marketing › Coupons, its dialogs and the Coupons card of a customer with a mocked `/api/`
(`?s=list|viewer|empty|ruling|customer`) at 1280 and 375 px in light and dark. Run from `apps/admin`
(`CHROME_PATH` names an installed browser):

    VITE_PATH=<vite package folder> node test/coupons-shots/run.mjs <out-dir> [name,name]
