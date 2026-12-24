# Membership overrides and seller card, screenshots (not part of CI)

Renders the open overrides of Memberships › Plans and the Membership card of the seller page with a
mocked `/api/` (`?s=manage|read|card|card-override`) and takes the overrides, the read-only view and
the card with its dialogs at 1280 and 375 px in light and dark.
Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/memberships-shots/run.mjs <out-dir>
