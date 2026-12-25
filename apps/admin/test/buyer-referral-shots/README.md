# Buyer referral page, screenshots (not part of CI)

Renders Marketing › Buyer referral, its dialogs and one referral with a mocked `/api/`
(`?s=rewards|first|ruling|viewer|problems|referrals|review|empty`) at 1280 and 375 px in light and
dark. Run from `apps/admin` (`CHROME_PATH` names an installed browser):

    VITE_PATH=<vite package folder> node test/buyer-referral-shots/run.mjs <out-dir> [name,name]
