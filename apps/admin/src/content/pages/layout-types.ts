// The sections-and-columns layout of a page as the layout API reads and writes it
// (docs: /mnt/project-files/handoffs/page-editor/layout-api.md, apps/api storefront module).
// The closed lists and limits of the section editor live here, once; the API stays the judge.

export const PRESETS = [
  'one',
  'halves',
  'two-thirds-one-third',
  'one-third-two-thirds',
  'thirds',
  'quarters',
] as const;
export type Preset = (typeof PRESETS)[number];

export const WIDTHS = ['full', 'content', 'narrow'] as const;
export type SectionWidth = (typeof WIDTHS)[number];
export const BACKGROUNDS = ['none', 'tint', 'brand'] as const;
export type SectionBackground = (typeof BACKGROUNDS)[number];
export const SPACINGS = ['compact', 'normal', 'roomy'] as const;
export type SectionSpacing = (typeof SPACINGS)[number];
export const SHOW_ON = ['all', 'desktop', 'phone'] as const;
export type SectionShowOn = (typeof SHOW_ON)[number];
export const ON_PHONES = ['stack', 'two-per-row', 'swipe'] as const;
export type SectionOnPhones = (typeof ON_PHONES)[number];

export const TITLE_MAX = 80;

export interface SectionColumn {
  readonly modules: readonly string[];
}

export interface Section {
  readonly id: string;
  readonly preset: Preset;
  readonly width: SectionWidth;
  readonly background: SectionBackground;
  readonly spacing: SectionSpacing;
  readonly title: string | null;
  readonly seeAll: { readonly path: string } | null;
  readonly showOn: SectionShowOn;
  readonly onPhones: SectionOnPhones;
  readonly shown: boolean;
  readonly columns: readonly SectionColumn[];
}

export type Layout = Readonly<Record<string, readonly Section[]>>;

export interface LayoutRules {
  readonly maxColumns: number;
  readonly widths: readonly string[];
  readonly maxSections: number;
  readonly maxSectionsBySlot?: Readonly<Record<string, number>>;
  readonly maxModulesPerColumn: number;
  readonly maxModules: number;
}

/** The share of the section each column of a preset takes, in twelfths. */
export const PRESET_SHARES: Readonly<Record<Preset, readonly number[]>> = {
  one: [12],
  halves: [6, 6],
  'two-thirds-one-third': [8, 4],
  'one-third-two-thirds': [4, 8],
  thirds: [4, 4, 4],
  quarters: [3, 3, 3, 3],
};

export const columnCount = (preset: Preset): number => PRESET_SHARES[preset].length;

/** The least share (in twelfths) a module needs: packages/ui storefront-modules registry. */
export const MODULE_MIN_SHARE: Readonly<Record<string, number>> = {
  banner: 3,
  'text-block': 4,
  'image-text': 6,
  faq: 6,
  'info-strip': 6,
  showcase: 6,
  slider: 6,
  'sellers-near-you': 6,
  'product-spotlight': 6,
  'product-shelf': 8,
  'category-circles': 12,
  'brand-header': 12,
  tiles: 6,
};

export const minShareOf = (module: string): number => MODULE_MIN_SHARE[module] ?? 12;

/** Whether a module fits a column of a preset. */
export const fitsColumn = (module: string, preset: Preset, column: number): boolean =>
  (PRESET_SHARES[preset][column] ?? 0) >= minShareOf(module);

/** The reason words key (under `layout.too-narrow`) for a module that does not fit a column. */
export const narrowReasonOf = (
  module: string,
): 'full' | 'two-thirds' | 'half' | 'third' | 'quarter' => {
  const share = minShareOf(module);
  return share >= 12
    ? 'full'
    : share >= 8
      ? 'two-thirds'
      : share >= 6
        ? 'half'
        : share >= 4
          ? 'third'
          : 'quarter';
};

export const isPreset = (value: string): value is Preset =>
  (PRESETS as readonly string[]).includes(value);

/** A fixed-slot-free page: the layout is a record of slot keys with section lists. */
export const sectionsOf = (layout: Layout, slot: string): readonly Section[] => layout[slot] ?? [];

export const placementIdsOf = (section: Section): readonly string[] =>
  section.columns.flatMap((column) => column.modules);

export const layoutApiPath = (pageApi: string): string => `${pageApi}/draft/layout`;

/** An internal site path: one leading slash, no scheme, no second slash, no space. */
export const isInternalPath = (value: string): boolean =>
  /^\/(?!\/)[^\s\\]*$/u.test(value) && !value.includes('..');
