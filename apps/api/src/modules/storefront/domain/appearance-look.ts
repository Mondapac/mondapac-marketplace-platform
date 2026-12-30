// The look of the buyer site that an admin sets in the Appearance tab (john 16 Dec 2026, design v2):
// the palettes (4 built in, up to 8 of the admin's own), which palette is the default and which ones
// buyers may pick in Personalization, the corner shape, the base text size, the fonts and the language
// picker of the store header. Code only:
// the colours are validated here (hex, and a readability gate) so a saved palette is always readable.

/** The six colour roles of a palette, with the storefront tokens they fill. */
export const PALETTE_ROLES = [
  'primary',
  'secondary',
  'highlight',
  'tint',
  'text',
  'muted',
] as const;
export type PaletteRole = (typeof PALETTE_ROLES)[number];

/** `--sf-teal`, `--sf-lagoon`, `--sf-saffron`, `--sf-mist`, `--sf-ink`, `--sf-slate`. */
export const PALETTE_TOKENS: Readonly<Record<PaletteRole, string>> = {
  primary: '--sf-teal',
  secondary: '--sf-lagoon',
  highlight: '--sf-saffron',
  tint: '--sf-mist',
  text: '--sf-ink',
  muted: '--sf-slate',
};

/** `--sf-on-accent`: the colour of text on the highlight colour, white or the palette's own text colour. */
export const ON_ACCENT_CHOICES = ['white', 'text'] as const;
export type OnAccent = (typeof ON_ACCENT_CHOICES)[number];

export interface PaletteColors {
  readonly primary: string;
  readonly secondary: string;
  readonly highlight: string;
  readonly tint: string;
  readonly text: string;
  readonly muted: string;
  readonly onAccent: OnAccent;
}

export interface BuiltInPalette {
  readonly code: 'A' | 'B' | 'C' | 'D';
  readonly name: string;
  readonly colors: PaletteColors;
}

/**
 * The four palettes that ship with the site, locked: they equal `apps/web/app/globals.css` (B is the
 * base `:root`). An admin may only duplicate one into a custom palette.
 */
export const BUILT_IN_PALETTES: readonly BuiltInPalette[] = Object.freeze([
  {
    code: 'B',
    name: 'Trusted Teal',
    colors: {
      primary: '#0e5a57',
      secondary: '#237a72',
      highlight: '#f2a93b',
      tint: '#dceae6',
      text: '#14211f',
      muted: '#52615e',
      onAccent: 'text',
    },
  },
  {
    code: 'A',
    name: 'Shared Table',
    colors: {
      primary: '#b4462b',
      secondary: '#4a2545',
      highlight: '#66733a',
      tint: '#efe3cf',
      text: '#2b201b',
      muted: '#6b5a4e',
      onAccent: 'white',
    },
  },
  {
    code: 'C',
    name: 'Midnight Bazaar',
    colors: {
      primary: '#283372',
      secondary: '#b0305a',
      highlight: '#a8c56a',
      tint: '#e4e2f1',
      text: '#151831',
      muted: '#5a5c72',
      onAccent: 'text',
    },
  },
  {
    code: 'D',
    name: 'Electric Bazaar',
    colors: {
      primary: '#4b22d6',
      secondary: '#ff5c4d',
      highlight: '#ffb627',
      tint: '#e8e1ff',
      text: '#170b3b',
      muted: '#5b5478',
      onAccent: 'text',
    },
  },
] as const);

export const BUILT_IN_CODES: readonly string[] = BUILT_IN_PALETTES.map((p) => p.code);
export const DEFAULT_PALETTE_CODE = 'B';
export const MAX_CUSTOM_PALETTES = 8;
export const MAX_PALETTE_NAME = 40;
/** The codes custom palettes may take: P1 to P8 (the same pattern the account column accepts). */
export const CUSTOM_CODES = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] as const;

export const isCustomCode = (value: unknown): value is (typeof CUSTOM_CODES)[number] =>
  typeof value === 'string' && (CUSTOM_CODES as readonly string[]).includes(value);

const HEX = /^#[0-9A-Fa-f]{6}$/u;
const CONTROL = /\p{C}|\u2028|\u2029/u;

export const isHexColour = (value: unknown): value is string =>
  typeof value === 'string' && HEX.test(value);

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.x relative luminance of `#rrggbb`. */
export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

/** WCAG contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** One readability check of the gate: the fields that carry it, the pair and the least ratio. */
export interface ContrastCheck {
  readonly role: PaletteRole | 'onAccent';
  readonly min: number;
}

/**
 * The gate (design v2, Q2): white on Primary 4.5; Secondary on white 4.5; text on Highlight
 * (the on-accent colour) 4.5; Text on Tint 7; Text on white 7; Muted on white 4.5. Returns the roles
 * that fail, empty when the palette is readable.
 */
export function failingRoles(colors: PaletteColors): ContrastCheck['role'][] {
  const white = '#ffffff';
  const onAccent = colors.onAccent === 'white' ? white : colors.text;
  const failing: ContrastCheck['role'][] = [];
  if (contrast(white, colors.primary) < 4.5) failing.push('primary');
  if (contrast(colors.secondary, white) < 4.5) failing.push('secondary');
  if (contrast(colors.highlight, onAccent) < 4.5) failing.push('highlight');
  if (contrast(colors.text, colors.tint) < 7 || contrast(colors.text, white) < 7)
    failing.push('text');
  if (contrast(colors.muted, white) < 4.5) failing.push('muted');
  return failing;
}

export interface CustomPalette {
  readonly code: (typeof CUSTOM_CODES)[number];
  readonly name: string;
  readonly colors: PaletteColors;
  /** Archived: buyers who kept it fall back to the default; the code stays reserved. */
  readonly archived: boolean;
}

/** The name trimmed, or false when empty, too long or holding control characters. */
export function normalisePaletteName(value: string): string | false {
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    Array.from(trimmed).length > MAX_PALETTE_NAME ||
    CONTROL.test(trimmed)
  ) {
    return false;
  }
  return trimmed;
}

export const CORNER_STYLES = ['sharp', 'soft', 'round'] as const;
export type CornerStyle = (typeof CORNER_STYLES)[number];
export const TEXT_SIZE_STEPS = ['standard', 'larger'] as const;
export type TextSizeStep = (typeof TEXT_SIZE_STEPS)[number];

/** `--sf-radius-card`, `-tile`, `-hero` in pixels for each corner style (Soft is today's look). */
export const CORNER_RADII: Readonly<
  Record<CornerStyle, { readonly card: number; readonly tile: number; readonly hero: number }>
> = {
  sharp: { card: 2, tile: 6, hero: 8 },
  soft: { card: 5, tile: 14, hero: 18 },
  round: { card: 10, tile: 20, hero: 24 },
};

/** Base text size: Larger multiplies the storefront text scale by 1.08. */
export const TEXT_SCALE: Readonly<Record<TextSizeStep, number>> = { standard: 1, larger: 1.08 };

/** The four font roles: heading and body for English, and one font each for Persian and Arabic. */
export const FONT_ROLES = ['enHeading', 'enBody', 'fa', 'ar'] as const;
export type FontRole = (typeof FONT_ROLES)[number];

/**
 * The closed list of font ids per role: `default` is what the site ships with (Plus Jakarta Sans,
 * Figtree, Vazirmatn, Noto Sans Arabic), the rest are self-hosted open-licence (SIL OFL) fonts whose
 * files and licence text live in apps/web/src/i18n/font-files. Approved by Jafar and Reza 17 Dec 2026
 * (Lora only as a heading; no serif UI body; Naskh only for Arabic). The column CHECK is a pattern, so
 * a new id needs no migration: add it here, the files in apps/web and the name in the admin messages.
 */
export const FONT_CHOICES: Readonly<Record<FontRole, readonly string[]>> = {
  enHeading: ['default', 'figtree', 'inter', 'dm-sans', 'lora'],
  enBody: ['default', 'inter', 'dm-sans', 'source-sans-3'],
  fa: ['default', 'noto-sans-arabic', 'plex-arabic'],
  ar: ['default', 'vazirmatn', 'plex-arabic', 'cairo', 'noto-naskh'],
};

export type FontChoices = Readonly<Record<FontRole, string>>;

export interface AppearanceLook {
  readonly defaultPalette: string;
  /** Buyers may pick a palette in Personalization; false hides the colour section for them. */
  readonly buyerChoice: boolean;
  /** The palette codes buyers may pick (built-in or custom, never archived). */
  readonly buyerPalettes: readonly string[];
  readonly customPalettes: readonly CustomPalette[];
  readonly corners: CornerStyle;
  readonly textSize: TextSizeStep;
  readonly fonts: FontChoices;
  /** The store header shows a language picker (ADR-0068 decision 8). */
  readonly languagePicker: boolean;
  /**
   * The languages an admin ticked for the picker, besides the Market's default (always shown). A
   * language that is turned off keeps its tick and counts again once it is published again.
   */
  readonly pickerLanguages: readonly string[];
}

/** The most languages the picker's list holds (the column CHECK has the same bound). */
export const MAX_PICKER_LANGUAGES = 50;

/**
 * The languages the store header offers: the Market's default first, then the ticked ones that are
 * published now. Empty (no picker) while it is off or only the default is left.
 */
export function offeredLanguages(
  look: Pick<AppearanceLook, 'languagePicker' | 'pickerLanguages'>,
  published: readonly string[],
): readonly string[] {
  if (!look.languagePicker) return [];
  const offered = published.filter(
    (code, index) => index === 0 || look.pickerLanguages.includes(code),
  );
  return offered.length > 1 ? offered : [];
}

/**
 * The look before the first admin change. The language picker is on with the languages that a Market starts
 * with (config/language-seed): it shows the ones that are published, and nothing while none is.
 */
export const DEFAULT_LOOK: AppearanceLook = Object.freeze({
  defaultPalette: DEFAULT_PALETTE_CODE,
  buyerChoice: true,
  buyerPalettes: Object.freeze(['B', 'A', 'C', 'D']),
  customPalettes: Object.freeze([]),
  corners: 'soft',
  textSize: 'standard',
  fonts: Object.freeze({ enHeading: 'default', enBody: 'default', fa: 'default', ar: 'default' }),
  languagePicker: true,
  pickerLanguages: Object.freeze(['ar', 'fa', 'hi', 'zh']),
});

/** The sections of the look that differ between two versions (for the audit trail). */
export const LOOK_SECTIONS = ['colours', 'shape', 'fonts', 'header'] as const;
export type LookSection = (typeof LOOK_SECTIONS)[number];

export function changedSections(before: AppearanceLook, after: AppearanceLook): LookSection[] {
  const changed: LookSection[] = [];
  if (
    before.defaultPalette !== after.defaultPalette ||
    before.buyerChoice !== after.buyerChoice ||
    JSON.stringify(before.buyerPalettes) !== JSON.stringify(after.buyerPalettes) ||
    JSON.stringify(before.customPalettes) !== JSON.stringify(after.customPalettes)
  ) {
    changed.push('colours');
  }
  if (before.corners !== after.corners || before.textSize !== after.textSize) changed.push('shape');
  if (JSON.stringify(before.fonts) !== JSON.stringify(after.fonts)) changed.push('fonts');
  if (
    before.languagePicker !== after.languagePicker ||
    JSON.stringify(before.pickerLanguages) !== JSON.stringify(after.pickerLanguages)
  ) {
    changed.push('header');
  }
  return changed;
}
