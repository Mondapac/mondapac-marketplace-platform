// The look an admin sets in Settings > Storefront settings > Appearance, as the buyer site reads it
// (`GET storefront/appearance`, phase 1 API). Pure: the answer is read again here before any of it
// reaches a style attribute, so a bad answer can only fall back to today's look (palette B, buyers
// choose among A to D, Soft corners, Standard text), never put stray text into a page.
import { PALETTES, PALETTE_SWATCHES, isPaletteCode, type Palette } from './preferences.ts';

export type OnAccent = 'white' | 'text';

export interface PaletteColours {
  readonly primary: string;
  readonly secondary: string;
  readonly highlight: string;
  readonly tint: string;
  readonly text: string;
  readonly muted: string;
  readonly onAccent: OnAccent;
}

export interface LookPalette {
  readonly code: Palette;
  readonly name: string;
  readonly builtIn: boolean;
  readonly buyerChoosable: boolean;
  readonly colours: PaletteColours;
}

/** The four font roles of the Appearance look (heading and body for English, one each for fa and ar). */
export const FONT_ROLES = ['enHeading', 'enBody', 'fa', 'ar'] as const;
export type FontRole = (typeof FONT_ROLES)[number];
export type FontPicks = Readonly<Record<FontRole, string>>;

/**
 * The closed list of font ids per role, the same as the API's (`FONT_CHOICES`); an id outside it is
 * read as `default`. Each id is a font whose files ship in `src/i18n/font-files` (src/i18n/fonts.ts).
 */
export const FONT_IDS: Readonly<Record<FontRole, readonly string[]>> = {
  enHeading: ['default', 'figtree', 'inter', 'dm-sans', 'lora'],
  enBody: ['default', 'inter', 'dm-sans', 'source-sans-3'],
  fa: ['default', 'noto-sans-arabic', 'plex-arabic'],
  ar: ['default', 'vazirmatn', 'plex-arabic', 'cairo', 'noto-naskh'],
};

/**
 * The font stack of each non-default id: the variable `next/font` sets, plus its own name for a Latin
 * font. An Arabic font stands first on its page (globals.css) and must draw nothing but its script, so
 * a copy installed on the device, which may have Latin letters too, is not named.
 */
const FONT_STACKS: Readonly<Record<string, string>> = {
  figtree: "var(--font-figtree), 'Figtree'",
  inter: "var(--font-inter), 'Inter'",
  'dm-sans': "var(--font-dm-sans), 'DM Sans'",
  lora: "var(--font-lora), 'Lora', Georgia",
  'source-sans-3': "var(--font-source-sans), 'Source Sans 3'",
  'noto-sans-arabic': 'var(--font-noto-arabic)',
  'plex-arabic': 'var(--font-plex-arabic)',
  vazirmatn: 'var(--font-vazirmatn)',
  cairo: 'var(--font-cairo)',
  'noto-naskh': 'var(--font-naskh)',
};

/** The style-sheet variable each role's font stack is written to (globals.css reads them). */
const FONT_TOKENS: Readonly<Record<FontRole, string>> = {
  enHeading: '--sf-head-font',
  enBody: '--sf-body-font',
  fa: '--sf-fa-font',
  ar: '--sf-ar-font',
};

export interface Look {
  readonly defaultPalette: Palette;
  /** Buyers may pick a palette in Personalization; off hides the colour section. */
  readonly buyerChoice: boolean;
  readonly palettes: readonly LookPalette[];
  readonly radii: { readonly card: number; readonly tile: number; readonly hero: number };
  /** Multiplier of the text scale (`--fs`); 1 is today's. */
  readonly textScale: number;
  /** The font id per role; `default` is the font the site ships with. */
  readonly fonts: FontPicks;
  /** The languages of the store header's picker, the default first; empty: no picker. */
  readonly headerLanguages: readonly string[];
}

/** The palette tokens a custom palette writes, by role (the same ones globals.css sets for A to D). */
const ROLE_TOKENS = [
  ['primary', '--sf-teal'],
  ['secondary', '--sf-lagoon'],
  ['highlight', '--sf-saffron'],
  ['tint', '--sf-mist'],
  ['text', '--sf-ink'],
  ['muted', '--sf-slate'],
] as const;
export const PALETTE_TOKEN_NAMES: readonly string[] = [
  ...ROLE_TOKENS.map(([, t]) => t),
  '--sf-on-accent',
];

const HEX = /^#[0-9a-f]{6}$/iu;
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The colours of the four shipped palettes, as the swatches export them (the sheet has the rest). */
const BUILT_IN_NAMES: Record<string, string> = {
  B: 'Trusted Teal',
  A: 'Shared Table',
  C: 'Midnight Bazaar',
  D: 'Electric Bazaar',
};

function builtInPalettes(): LookPalette[] {
  return PALETTES.map((code) => {
    const [primary, secondary, highlight] = PALETTE_SWATCHES[code].map((c) => c.toLowerCase()) as [
      string,
      string,
      string,
    ];
    return {
      code,
      name: BUILT_IN_NAMES[code]!,
      builtIn: true,
      buyerChoosable: true,
      // Only the three swatch colours are used for built-ins (their tokens come from the sheet).
      colours: {
        primary,
        secondary,
        highlight,
        tint: '#ffffff',
        text: '#000000',
        muted: '#000000',
        onAccent: 'text',
      },
    };
  });
}

/** Today's look: what the site shows with no saved look or when the API cannot be read. */
export const DEFAULT_LOOK: Look = Object.freeze({
  defaultPalette: 'B',
  buyerChoice: true,
  palettes: builtInPalettes(),
  radii: { card: 5, tile: 14, hero: 18 },
  textScale: 1,
  fonts: Object.freeze({ enHeading: 'default', enBody: 'default', fa: 'default', ar: 'default' }),
  headerLanguages: Object.freeze([]),
});

function coloursOf(value: unknown): PaletteColours | null {
  if (!isObject(value)) return null;
  const out: Record<string, string> = {};
  for (const [role] of ROLE_TOKENS) {
    const colour = value[role];
    if (typeof colour !== 'string' || !HEX.test(colour)) return null;
    out[role] = colour.toLowerCase();
  }
  if (value.onAccent !== 'white' && value.onAccent !== 'text') return null;
  return { ...(out as unknown as PaletteColours), onAccent: value.onAccent };
}

function radiusOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 40
    ? value
    : fallback;
}

function fontsOf(value: unknown): FontPicks {
  const out: Record<string, string> = {};
  for (const role of FONT_ROLES) {
    const id = isObject(value) ? value[role] : undefined;
    out[role] = typeof id === 'string' && FONT_IDS[role].includes(id) ? id : 'default';
  }
  return out as unknown as FontPicks;
}

const LANGUAGE = /^[a-z]{2,3}$/u;

/** The picker's languages: bare codes, each once; an answer without them has no picker. */
function headerLanguagesOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const codes = (value.slice(0, 51) as unknown[]).filter(
    (code): code is string => typeof code === 'string' && LANGUAGE.test(code),
  );
  return [...new Set(codes)];
}

/** The look from an API answer; anything unusable is today's look (one bad palette is dropped). */
export function lookOf(body: unknown): Look {
  if (!isObject(body) || !Array.isArray(body.palettes) || !isObject(body.shape))
    return DEFAULT_LOOK;
  const palettes: LookPalette[] = [];
  const seen = new Set<string>();
  for (const row of body.palettes as unknown[]) {
    if (palettes.length >= 12 || !isObject(row) || !isPaletteCode(row.code) || seen.has(row.code))
      continue;
    const builtIn = (PALETTES as readonly string[]).includes(row.code);
    const name =
      typeof row.name === 'string' && row.name.trim() !== '' && row.name.length <= 40
        ? row.name.trim()
        : null;
    // Built-in colours live in the style sheet, so only a custom palette needs readable colours here.
    const colours = coloursOf(row.colors);
    if (colours === null || name === null) continue;
    seen.add(row.code);
    palettes.push({
      code: row.code,
      name,
      builtIn,
      buyerChoosable: row.buyerChoosable === true,
      colours,
    });
  }
  // Without the four shipped palettes the answer is not trusted as a whole.
  if (!PALETTES.every((code) => seen.has(code))) return DEFAULT_LOOK;
  const wantedDefault = body.defaultPalette;
  const defaultPalette =
    isPaletteCode(wantedDefault) && seen.has(wantedDefault)
      ? wantedDefault
      : DEFAULT_LOOK.defaultPalette;
  const radii = isObject(body.shape.radii) ? body.shape.radii : {};
  const scale = body.shape.textScale;
  return {
    defaultPalette,
    buyerChoice: body.buyerChoice !== false,
    palettes,
    radii: {
      card: radiusOf(radii.card, DEFAULT_LOOK.radii.card),
      tile: radiusOf(radii.tile, DEFAULT_LOOK.radii.tile),
      hero: radiusOf(radii.hero, DEFAULT_LOOK.radii.hero),
    },
    textScale: typeof scale === 'number' && scale >= 1 && scale <= 1.3 ? scale : 1,
    fonts: fontsOf(body.fonts),
    headerLanguages: headerLanguagesOf(body.headerLanguages),
  };
}

/** The palettes a buyer may pick (empty when the admin switched buyer choice off). */
export function choosablePalettes(look: Look): readonly LookPalette[] {
  return look.buyerChoice ? look.palettes.filter((p) => p.buyerChoosable) : [];
}

/** The palette shown to a buyer: their kept choice when still allowed, else the admin's default. */
export function effectivePalette(look: Look, kept: Palette | null): LookPalette {
  const byCode = (code: string) => look.palettes.find((p) => p.code === code);
  const chosen = kept === null ? undefined : choosablePalettes(look).find((p) => p.code === kept);
  return chosen ?? byCode(look.defaultPalette) ?? byCode('B')!;
}

/** The token values a custom palette writes on the page root; built-in palettes need none. */
export function paletteTokens(palette: LookPalette): Record<string, string> {
  if (palette.builtIn) return {};
  const c = palette.colours;
  const out: Record<string, string> = {};
  for (const [role, token] of ROLE_TOKENS) out[token] = c[role];
  out['--sf-on-accent'] = c.onAccent === 'white' ? '#ffffff' : c.text;
  return out;
}

/** The corner and text-size tokens; empty when they equal the style sheet's own values. */
export function shapeTokens(look: Look): Record<string, string> {
  const out: Record<string, string> = {};
  const d = DEFAULT_LOOK.radii;
  if (look.radii.card !== d.card) out['--sf-radius-card'] = `${look.radii.card}px`;
  if (look.radii.tile !== d.tile) out['--sf-radius-tile'] = `${look.radii.tile}px`;
  if (look.radii.hero !== d.hero) out['--sf-radius-hero'] = `${look.radii.hero}px`;
  if (look.textScale !== 1) out['--sf-text-scale'] = String(look.textScale);
  return out;
}

/** The font stacks of the roles whose font is not the shipped one; empty for the default look. */
export function fontTokens(look: Look): Record<string, string> {
  const out: Record<string, string> = {};
  for (const role of FONT_ROLES) {
    const stack = FONT_STACKS[look.fonts[role]];
    if (stack !== undefined) out[FONT_TOKENS[role]] = stack;
  }
  return out;
}

/** All inline tokens for the page root, for a buyer whose palette is `palette`. */
export function rootTokens(look: Look, palette: LookPalette): Record<string, string> {
  return { ...paletteTokens(palette), ...shapeTokens(look), ...fontTokens(look) };
}

/** The `data-palette` value: only a built-in other than B has a rule in the style sheet. */
export function paletteAttribute(palette: LookPalette): string | undefined {
  return palette.builtIn && palette.code !== 'B' ? palette.code : undefined;
}
