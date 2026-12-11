# Seller page Photo studio card, screenshots (not part of CI)

Photo studio phase 3i: the Photo studio card of the admin seller page (Plan tab, under Membership).
Shots: `plan` (automatic plan, photos in every state), `override` (an open override, an admin-forced
Original, failed photos), `market-off` (the Market's cutout switch is off), `studio-off`. 1280 and 390
px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> node test/seller-photo-studio-shots/run.mjs <out-dir>

`ONLY=<shot>` takes one shot; `WIDTHS` defaults to `1280,390`.
