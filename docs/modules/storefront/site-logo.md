# Storefront settings: Appearance tab, Logo card

The site logo of the buyer site header and footer, set by an admin in Settings > Storefront
settings > Appearance (design: `design/storefront/site-logo/site-logo-design-fa.html`, john
16 Dec 2026). The Appearance tab is shared with the later cards (colours, fonts, shape), which use
the same permission pair.

## Behaviour

- Three slots: **main** (header, and footer unless it has its own), **mark** (small square, phone
  header; falls back to main) and an optional **footer** logo behind a switch. One alt text
  (default: the store name).
- Input PNG, WebP or JPEG, at most 2 MiB, at least 120 px tall (the mark 120 x 120), a wide logo at
  most 8:1. SVG is phase 2 (register: `site-logo-svg`).
- Output is rebuilt by sharp from the pixels: PNG, WebP and AVIF (never JPEG, so transparency stays),
  heights 40 and 80 px (the mark 32 and 64 px), no metadata. The upload is not kept.
- Saving publishes at once. A new upload is a new picture id, so the picture URL is its version and
  is cached for a year (`immutable`).
- No picture: the buyer site keeps the leaf icon and the store name; an uploaded logo does not follow
  the buyer palette.

## API

| Route | Key | Use |
| --- | --- | --- |
| `GET storefront/admin/appearance/logo` | `storefront.appearance.view` | settings in force and the pictures |
| `PUT storefront/admin/appearance/logo` | `storefront.appearance.manage` | save all slots, switch and alt (`expectedVersion`) |
| `POST storefront/admin/appearance/logo/images` | `storefront.appearance.manage` | upload one picture for a slot (base64 JSON) |
| `GET storefront/admin/appearance/logo/images/:imageId/:size[.webp\|.avif]` | `storefront.appearance.view` | one rendition for the admin preview (private cache) |
| `GET storefront/appearance` | none | `{ logo }` for the buyer app (later also palette and fonts) |
| `GET storefront/site-logo-images/:market/:imageId/:size[.webp\|.avif]` | none | one rendition; served by id whether saved or not (an unsaved upload is reachable only by its id, which only the uploading admin has) |

Settings are insert-only versions (`storefront.site_logo_settings`); two admins saving from one
version conflict (409 `storefront.conflict`). Audit: `storefront.site-logo.upload` and
`storefront.site-logo.changed` (which slots changed, never the alt text).

## Data

`storefront.site_logo_images`, `site_logo_renditions` and `site_logo_settings`, all insert-only
(migration `20261217000000_storefront_site_logo`). The settings name pictures by id with no foreign
key; the use case checks each id is a picture of this Market made for that slot.

## Notes

- `storefront.appearance.view` is not in the Viewer role: Viewer is at the 40-key cap of a seeded
  role (`role-seed-budget.ts`), so a platform admin grants the key role by role.
- Shared image pipeline: `processImage` with `transparent: true` writes PNG as the first format
  and keeps alpha in WebP and AVIF.
