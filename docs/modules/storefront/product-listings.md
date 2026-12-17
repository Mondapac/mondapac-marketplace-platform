# Storefront product listings settings (admin tab)

Lazy load phase 2. Settings › Storefront › Product listings (`/settings/storefront/listings`),
the second tab after Appearance (`apps/admin/src/appearance/storefront-tabs.tsx`).

- Reads and writes `settings/admin/storefront-listing` (phase 1, keys
  `settings.storefront-listing.view` / `.manage`): loading style, products per load, automatic
  loads before the button, maximum products on one page. One save, all or nothing, each setting
  with its `expectedVersion`; a reviewed Market asks for a note.
- Code: `apps/admin/src/storefront-listing/`. Automatic loads is disabled outside the automatic
  style, the maximum outside Load more and automatic; values are checked in the page and again
  by the API.
- The Storefront settings link in the Settings menu shows for either the Appearance or the
  Product listings view key; `/settings/storefront` opens the first tab the admin may see.
- The buyer site does not read these settings yet (phase 3).
