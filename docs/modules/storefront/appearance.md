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
  The list (phase 4, below) is closed; uploading font files is a register item.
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

## Admin cards (phase 2)

The Appearance tab (`apps/admin/src/appearance/`) now holds Logo, Colours, Shape and a live preview
under one save bar. The Logo and the look are two resources with their own versions: one Save writes
the part that changed (logo first, then the look), each with the version the admin saw; a stale
version keeps the draft and shows a compare view for that part. The BFF allows
`storefront/admin/appearance/look` (GET and PUT).

- Colours: a table of the four built-in palettes (locked, can be duplicated) and the admin's own, with
  the shop palette radio and a Buyers-can-choose tick per row, a "Let buyers change the palette" switch
  and a New palette button. A saved own palette is archived or restored, never removed (the API refuses
  dropping it); an unsaved one can be removed. The shop palette cannot be archived.
- The palette drawer holds the name, six colours (colour picker plus `#RRGGBB` field) and the Text on
  Highlight choice. It shows each pair's contrast ratio at once, using the same gate as the API
  (`look-types.ts` repeats the maths); a weak or unnamed palette is not accepted and the drawer names
  the pair. The drawer is rendered outside the page form (a form cannot hold a form).
- Shape: Corners (Sharp, Soft, Round) and Base text size (Standard, Larger) as segmented controls.
- Fonts (phase 4): one select per role from the closed list the API sends (`fontChoices`), names from
  the admin messages, a Reset to default button, and the changed fonts in the compare view. The panel
  does not load the fonts for a sample line (register: appearance-font-samples).
- Panel code writes no raw colour: sample colours in specs and the screenshot harness are built from
  their digits (`#${digits}`).
- Screenshots: `apps/admin/test/appearance-shots` (harness) and
  `/mnt/project-files/design/storefront/appearance/shots-phase2/`.
Not done (register): nearest-colour suggestion in the drawer, preview beside the cards on desktop.

## Phase 4: fonts (john 17 Dec 2026; list approved by Jafar and Reza the same day)

`FONT_CHOICES` in `domain/appearance-look.ts` is the closed list, all SIL OFL 1.1, self-hosted:

| Role | Ids (first is the shipped font) |
|---|---|
| English heading | `default` (Plus Jakarta Sans), `figtree`, `inter`, `dm-sans`, `lora` (serif) |
| English body | `default` (Figtree), `inter`, `dm-sans`, `source-sans-3` |
| Persian | `default` (Vazirmatn), `noto-sans-arabic`, `plex-arabic` |
| Arabic | `default` (Noto Sans Arabic), `vazirmatn`, `plex-arabic`, `cairo`, `noto-naskh` |

Review changes: Lora only as a heading (no serif UI text), Naskh only for Arabic, no Playfair Display
(a hairline display face under 20 px, old-style digits), Cairo added for Arabic. A new id needs no
migration (the column CHECK is a pattern): add it to the list, the files and licence text to
`apps/web/src/i18n/font-files`, and the name to the admin messages. A stored id that is no longer in
the list is answered as `default`, so the site never shows a bare system font. Deferred (register):
font samples in the panel, latin-ext subset, per-font size and line height, variable files, pair hint.

Font licences: every file is SIL OFL 1.1 and is the unmodified subset woff2 that `@fontsource` publishes
(we do not re-subset or edit glyphs), with the licence text beside it. Only Lora declares a Reserved
Font Name ("Lora"). The OFL forbids using a reserved name for a *modified* version, so if a font with
a Reserved Font Name is ever re-subset or edited by us, its family name must be changed first; the
files we ship are the publisher's own, so they keep the name. The font-id column CHECK is
`^[a-z][a-z0-9-]{0,31}$`, which accepts every id in the list (`source-sans-3`, `plex-arabic`, `noto-naskh`,
`dm-sans`, ...), and a spec in the API keeps the list inside that pattern.
### Phase 4b: the buyer site renders the fonts

- `apps/web/src/preferences/appearance.ts` reads `fonts` (a closed list again, `FONT_IDS`; an id outside it
  is `default`) and writes the chosen stacks inline on `<html>` as `--sf-head-font`, `--sf-body-font`,
  `--sf-fa-font`, `--sf-ar-font`; `app/globals.css` builds `--sf-font-head/body` from them (script font
  first but held to its own letters, so Latin letters and prices keep the English fonts on fa and ar pages;
  docs/modules/languages/notes.md, "The buyer site in twelve languages").
- `src/i18n/fonts.ts` declares every font with `next/font/local` (files and licence text in
  `src/i18n/font-files`), none preloaded except the shipped ones, and `fontClassNames(locale, picks)` puts
  only the chosen fonts' variables on `<html>`: a font that is not chosen is never downloaded.
- Adding a font: files and `LICENSE-*.txt` to `font-files`, a `localFont` and a `VARIABLE` entry in
  `fonts.ts`, an id in `FONT_IDS` and `FONT_STACKS`, the API's `FONT_CHOICES`, the admin name.
- Specimen picture of every font in the three scripts:
  `/mnt/project-files/design/storefront/appearance/shots-phase4/fonts-specimen.webp`.
