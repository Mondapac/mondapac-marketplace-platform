# Seller referral page, screenshots (not part of CI)

Renders Marketing › Seller referral, its dialogs and one referral with a mocked `/api/`
(`?s=rewards|first|ruling|off|viewer|referrals|review|empty|capped`) at 1280 and 375 px in light and
dark. Run from `apps/admin` (`CHROME_PATH` names an installed browser):

    VITE_PATH=<vite package folder> node test/seller-referral-shots/run.mjs <out-dir> [name,name]
