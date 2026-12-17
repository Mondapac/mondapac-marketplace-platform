# Storefront settings: Appearance tab, look (colours, shape, fonts)

The look of the buyer site, set by an admin in Settings > Storefront settings > Appearance, beside the
Logo card (design: `design/storefront/appearance/storefront-appearance-design-fa.html` v2, john 16 Dec
2026; build phases 1 API, 2 admin cards, 3 storefront render, 4 fonts). This page records phase 1, the
API. The tab uses the logo's permission pair `storefront.appearance.view` and `.manage`.

## Decisions (john, 16 Dec 2026)

- Buyers keep their palette choice in Personalization, only from palettes the admin marks buyer
  selectable; with `buyerChoice` off the colour section is hidden for buyers.
- An admin may create palettes (P1 to P8, at most 8). Six colours and the on-accent choice per palette.
  The four shipped palettes (A to D) are locked and live in code (`domain/appearance-look.ts`), equal to
  `apps/web/app/globals.css`; an admin can only copy one.
- Fonts come from a closed list of self-hosted open-licence fonts per role (EN heading, EN body, FA, AR).
  Until phase 4 the list holds only `default`. Uploading font files is a register item.
- The product photo background stays in Photo studio.

## Readability gate (a saved palette that is not archived must pass)

White on Primary 4.5; Secondary on white 4.5; text on Highlight (white or the palette text colour, per
`onAccent`) 4.5; Text on Tint 7; Text on white 7; Muted on white 4.5 (WCAG contrast ratios). A failing
role answers `validation.failed` with code `contrast` on `customPalettes.N.colors.<role>`. Colours are
`#rrggbb` only, checked here and again by the buyer app before it writes them into a style attribute.

## Data

`storefront.appearance_settings`: insert-only versions per Market (primary key `(market_id, version)`, so
two admins saving from one version conflict). One row holds the whole look: default palette, buyer choice
and list, the custom palettes as a JSON array (CHECK: array, at most 8), corners (`sharp`, `soft`, `round`),
text size (`standard`, `larger`) and four font ids. Built-in palettes are in code rather than rows so
every Market gets them (a deviation from the brief, which seeded them by migration). No row means version 0:
palette B, buyers choose among A to D, Soft corners, Standard text, default fonts: exactly today's site.
`identity.accounts.storefront_palette` now also accepts `P1` to `P8`; an archived or missing palette falls
back to the default in the buyer app (phase 3).

A saved custom palette cannot be left out of a later save (buyers may hold its code): archive it instead.
Corner radii in pixels (card, tile, hero): Sharp 2, 6, 8; Soft 5, 14, 18 (today); Round 10, 20, 24. Larger
text multiplies the text scale by 1.08.

## API

| Route                                  | Key               | Use                                                                                                                                    |
| -------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET storefront/admin/appearance/look` | appearance.view   | The look, all palettes (archived too), font choices                                                                                    |
| `PUT storefront/admin/appearance/look` | appearance.manage | Save the whole look; `expectedVersion`; audited (`storefront.appearance.changed`)                                                      |
| `GET storefront/appearance`            | none              | `{ logo, version, defaultPalette, buyerChoice, palettes, shape, fonts }`, no archived palettes, `no-store` (the buyer app caches 60 s) |

No step-up: the look changes no money or access. Future ideas are in `docs/future-enhancements`
(`FE-20261217-appearance-*`).

## Buyer site (phase 3, apps/web)

The root layout reads `GET storefront/appearance` once per request (`src/preferences/appearance-source.ts`,
shared with the shell's logo read) and checks it again in `src/preferences/appearance.ts`: only `#rrggbb`
colours, bounded radii and text scale, all four shipped palettes present, else today's look (palette B,
buyers choose among A to D, Soft corners, Standard text). Nothing but those values reaches a style attribute.

- Palette shown: the buyer's `sf-palette` cookie while the admin still offers it (buyer choice on and the
  palette selectable), else the admin's default. A built-in palette other than B sets `data-palette` as before;
  a custom palette (P1 to P8) writes the six tokens and `--sf-on-accent` as inline styles on `<html>`.
- Shape: `--sf-radius-card|tile|hero` and `--sf-text-scale` (multiplies `--fs` in every breakpoint and in
  the Large/Small toggle) are written only when they differ from the sheet's values.
- Personalization lists only the selectable palettes, with the admin's names for custom ones; with buyer
  choice off, or none selectable, the colour section is hidden. A choice applies at once
  (`applyPalette` in `appearance-client.tsx`, also used when the account's palette is read after sign-in).
- Not here: fonts (phase 4); the PWA `theme-color` and manifest stay palette B (item in the register).
