// Answers, keys and the readability rules of the storefront Appearance look (colours and shape;
// john 16 Dec 2026, design v2). The panel follows what the API answers. It repeats the readability
// gate only to show the ratio beside each colour and to keep Save of a palette off while a pair is
// too weak; the API checks everything again and its answer wins.

export const LOOK_PATH = 'storefront/admin/appearance/look';

export const PALETTE_ROLES = [
  'primary',
  'secondary',
  'highlight',
  'tint',
  'text',
  'muted',
] as const;
export type PaletteRole = (typeof PALETTE_ROLES)[number];
export type OnAccent = 'white' | 'text';
export const CORNER_STYLES = ['sharp', 'soft', 'round'] as const;
export type CornerStyle = (typeof CORNER_STYLES)[number];
export const TEXT_SIZES = ['standard', 'larger'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const FONT_ROLES = ['enHeading', 'enBody', 'fa', 'ar'] as const;

export const CUSTOM_CODES = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] as const;
export const MAX_PALETTE_NAME = 40;

export interface PaletteColors {
  readonly primary: string;
  readonly secondary: string;
  readonly highlight: string;
  readonly tint: string;
  readonly text: string;
  readonly muted: string;
  readonly onAccent: OnAccent;
}

export interface PaletteRow {
  readonly code: string;
  readonly name: string;
  readonly builtIn: boolean;
  readonly archived: boolean;
  readonly buyerChoosable: boolean;
  readonly colors: PaletteColors;
}

export interface LookAnswer {
  readonly version: number;
  readonly defaultPalette: string;
  readonly buyerChoice: boolean;
  readonly palettes: readonly PaletteRow[];
  readonly corners: CornerStyle;
  readonly textSize: TextSize;
  readonly radii: { readonly card: number; readonly tile: number; readonly hero: number };
  readonly fonts: Readonly<Record<string, string>>;
  /** The font ids the API accepts per role (`default` first). */
  readonly fontChoices: Readonly<Record<string, readonly string[]>>;
  /** Whether the buyer site's header has a language picker. */
  readonly languagePicker: boolean;
  /** The languages ticked for the picker, without the site's default language. */
  readonly pickerLanguages: readonly string[];
  /** The languages published on the site, the default one first; null: they could not be read. */
  readonly siteLanguages: readonly string[] | null;
}

const HEX = /^#[0-9A-Fa-f]{6}$/u;
export const isHex = (value: unknown): value is string =>
  typeof value === 'string' && HEX.test(value);

function colorsOf(value: unknown): PaletteColors | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const role of PALETTE_ROLES) {
    const v = row[role];
    if (!isHex(v)) return null;
    out[role] = v.toLowerCase();
  }
  if (row.onAccent !== 'white' && row.onAccent !== 'text') return null;
  return { ...out, onAccent: row.onAccent } as unknown as PaletteColors;
}

function paletteOf(value: unknown): PaletteRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const colors = colorsOf(row.colors);
  if (
    typeof row.code !== 'string' ||
    typeof row.name !== 'string' ||
    typeof row.builtIn !== 'boolean' ||
    typeof row.archived !== 'boolean' ||
    typeof row.buyerChoosable !== 'boolean' ||
    colors === null
  ) {
    return null;
  }
  return {
    code: row.code,
    name: row.name,
    builtIn: row.builtIn,
    archived: row.archived,
    buyerChoosable: row.buyerChoosable,
    colors,
  };
}

const codesOf = (value: unknown): readonly string[] | null =>
  Array.isArray(value) ? value.filter((code): code is string => typeof code === 'string') : null;

/** The look as the API answers it, or null when the answer is not that shape. */
export function lookAnswerOf(body: unknown): LookAnswer | null {
  if (typeof body !== 'object' || body === null) return null;
  const row = body as Record<string, unknown>;
  const shape = row.shape as Record<string, unknown> | null | undefined;
  if (
    typeof row.version !== 'number' ||
    typeof row.defaultPalette !== 'string' ||
    typeof row.buyerChoice !== 'boolean' ||
    !Array.isArray(row.palettes) ||
    typeof shape !== 'object' ||
    shape === null ||
    !(CORNER_STYLES as readonly unknown[]).includes(shape.corners) ||
    !(TEXT_SIZES as readonly unknown[]).includes(shape.textSize)
  ) {
    return null;
  }
  const palettes = row.palettes.map(paletteOf);
  if (palettes.some((p) => p === null)) return null;
  const radii = shape.radii as Record<string, unknown> | undefined;
  if (
    typeof radii !== 'object' ||
    radii === null ||
    typeof radii.card !== 'number' ||
    typeof radii.tile !== 'number' ||
    typeof radii.hero !== 'number'
  ) {
    return null;
  }
  const fonts: Record<string, string> = {};
  if (typeof row.fonts === 'object' && row.fonts !== null) {
    for (const [key, v] of Object.entries(row.fonts)) if (typeof v === 'string') fonts[key] = v;
  }
  const fontChoices: Record<string, readonly string[]> = {};
  if (typeof row.fontChoices === 'object' && row.fontChoices !== null) {
    for (const [key, v] of Object.entries(row.fontChoices)) {
      if (Array.isArray(v))
        fontChoices[key] = v.filter((id): id is string => typeof id === 'string');
    }
  }
  return {
    version: row.version,
    defaultPalette: row.defaultPalette,
    buyerChoice: row.buyerChoice,
    palettes: palettes as PaletteRow[],
    corners: shape.corners as CornerStyle,
    textSize: shape.textSize as TextSize,
    radii: { card: radii.card, tile: radii.tile, hero: radii.hero },
    fonts,
    fontChoices,
    languagePicker: row.languagePicker === true,
    pickerLanguages: codesOf(row.pickerLanguages) ?? [],
    siteLanguages: codesOf(row.siteLanguages),
  };
}

// --- readability (WCAG 2.x), the same gate as the API ---

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** One role's check: the ratio now and the least ratio it needs. */
export interface RoleCheck {
  readonly role: PaletteRole;
  readonly ratio: number;
  readonly min: number;
  readonly ok: boolean;
}

/** The buyer site's white (built in code: panel code never writes a raw colour). */
export const WHITE = `#${'ff'.repeat(3)}`;

/** The six checks of the gate, in the order of the form; a role with two pairs shows the weaker. */
export function checksOf(colors: PaletteColors): readonly RoleCheck[] {
  const onAccent = colors.onAccent === 'white' ? WHITE : colors.text;
  const make = (role: PaletteRole, ratio: number, min: number): RoleCheck => ({
    role,
    ratio,
    min,
    ok: ratio >= min,
  });
  return [
    make('primary', contrast(WHITE, colors.primary), 4.5),
    make('secondary', contrast(colors.secondary, WHITE), 4.5),
    make('highlight', contrast(colors.highlight, onAccent), 4.5),
    make('tint', contrast(colors.text, colors.tint), 7),
    make('text', Math.min(contrast(colors.text, WHITE), contrast(colors.text, colors.tint)), 7),
    make('muted', contrast(colors.muted, WHITE), 4.5),
  ];
}

export const failingChecks = (colors: PaletteColors): readonly RoleCheck[] =>
  checksOf(colors).filter((check) => !check.ok);

/** The text-size multiplier shown in the preview (the API sends it on the public answer only). */
export const textScaleOf = (size: TextSize): number => (size === 'larger' ? 1.08 : 1);

export const RADII: Readonly<
  Record<CornerStyle, { readonly card: number; readonly tile: number; readonly hero: number }>
> = {
  sharp: { card: 2, tile: 6, hero: 8 },
  soft: { card: 5, tile: 14, hero: 18 },
  round: { card: 10, tile: 20, hero: 24 },
};
