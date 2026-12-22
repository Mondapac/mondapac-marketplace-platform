// The sections and columns of a page (page editor design v5, phase 2, PR 2.2). The buyer read
// `GET storefront/pages/<key>` carries `page.layout` next to `page.slots` (docs/modules/storefront):
// null while nobody saved a layout, and the page is drawn one module after another as before. A
// layout names every module by its placement id; it never carries content. This file only checks
// the answer; the site never trusts it (a bad section leaves the whole slot in plain order).

export const PRESETS = [
  'one',
  'halves',
  'two-thirds-one-third',
  'one-third-two-thirds',
  'thirds',
  'quarters',
] as const;
export type LayoutPreset = (typeof PRESETS)[number];

/** How many columns each preset has. */
export const PRESET_COLUMNS: Readonly<Record<LayoutPreset, number>> = {
  one: 1,
  halves: 2,
  'two-thirds-one-third': 2,
  'one-third-two-thirds': 2,
  thirds: 3,
  quarters: 4,
};

export interface LayoutSection {
  readonly id: string;
  readonly preset: LayoutPreset;
  readonly width: 'full' | 'content' | 'narrow';
  readonly background: 'none' | 'tint' | 'brand';
  readonly spacing: 'compact' | 'normal' | 'roomy';
  readonly title: string | null;
  /** An internal path of this site, only with a title. */
  readonly seeAll: string | null;
  readonly showOn: 'all' | 'desktop' | 'phone';
  readonly onPhones: 'stack' | 'two-per-row' | 'swipe';
  /** Placement ids per column, in reading order. */
  readonly columns: readonly (readonly string[])[];
}

const WIDTHS = ['full', 'content', 'narrow'] as const;
const BACKGROUNDS = ['none', 'tint', 'brand'] as const;
const SPACINGS = ['compact', 'normal', 'roomy'] as const;
const SHOW_ON = ['all', 'desktop', 'phone'] as const;
const ON_PHONES = ['stack', 'two-per-row', 'swipe'] as const;
const MAX_SECTIONS = 20;
const MAX_MODULES_PER_COLUMN = 3;
const ID = /^[A-Za-z0-9_-]{1,64}$/u;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T | null {
  if (value === undefined) return fallback;
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/** An internal path: one leading slash, no scheme, no second slash, no control characters. */
const internalPath = (value: unknown): string | null =>
  typeof value === 'string' && value.length <= 200 && /^\/(?!\/)[^\s\\]*$/u.test(value)
    ? value
    : null;

function sectionOf(raw: unknown): LayoutSection | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  const preset = oneOf(raw.preset, PRESETS, 'one');
  const width = oneOf(raw.width, WIDTHS, 'content');
  const background = oneOf(raw.background, BACKGROUNDS, 'none');
  const spacing = oneOf(raw.spacing, SPACINGS, 'normal');
  const showOn = oneOf(raw.showOn, SHOW_ON, 'all');
  const onPhones = oneOf(raw.onPhones, ON_PHONES, 'stack');
  if (
    preset === null ||
    width === null ||
    background === null ||
    spacing === null ||
    showOn === null ||
    onPhones === null
  )
    return null;
  // Narrow is for a one-column section only.
  if (width === 'narrow' && preset !== 'one') return null;
  const title =
    typeof raw.title === 'string' && raw.title.trim() !== '' && raw.title.length <= 80
      ? raw.title
      : null;
  let seeAll: string | null = null;
  if (isObject(raw.seeAll)) {
    seeAll = internalPath(raw.seeAll.path);
    // "See all" needs a title (it is the link's section name for screen readers).
    if (seeAll === null || title === null) seeAll = null;
  }
  if (!Array.isArray(raw.columns) || raw.columns.length !== PRESET_COLUMNS[preset]) return null;
  const columns: string[][] = [];
  for (const column of raw.columns as unknown[]) {
    if (!isObject(column) || !Array.isArray(column.modules)) return null;
    if (column.modules.length > MAX_MODULES_PER_COLUMN) return null;
    const ids: string[] = [];
    for (const id of column.modules as unknown[]) {
      if (typeof id !== 'string' || !ID.test(id)) return null;
      ids.push(id);
    }
    columns.push(ids);
  }
  return {
    id: raw.id,
    preset,
    width,
    background,
    spacing,
    title,
    seeAll,
    showOn,
    onPhones,
    columns,
  };
}

/**
 * The sections of one slot, or null when the page has no stored layout for it or the answer is not
 * a sound layout (then the slot is drawn in plain order, never half-way).
 */
export function slotLayoutOf(layout: unknown, slot: string): readonly LayoutSection[] | null {
  if (!isObject(layout) || !Array.isArray(layout[slot])) return null;
  const raw = layout[slot] as unknown[];
  if (raw.length === 0 || raw.length > MAX_SECTIONS) return null;
  const sections: LayoutSection[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const section = sectionOf(entry);
    if (section === null || seen.has(section.id)) return null;
    seen.add(section.id);
    sections.push(section);
  }
  // A placement stands once on the page.
  const placed = new Set<string>();
  for (const section of sections)
    for (const column of section.columns)
      for (const id of column) {
        if (placed.has(id)) return null;
        placed.add(id);
      }
  return sections;
}

/**
 * The layout of a published page answer (`{ kind: 'page', page: { slots, layout } }`): every slot
 * in the order the answer lists the slots, or null for a page without one.
 */
export function pageLayoutOf(body: unknown): readonly LayoutSection[] | null {
  if (!isObject(body) || body.kind !== 'page' || !isObject(body.page)) return null;
  const layout = body.page.layout;
  if (!isObject(layout) || !Array.isArray(body.page.slots)) return null;
  const all: LayoutSection[] = [];
  for (const slot of body.page.slots as unknown[]) {
    if (!isObject(slot) || typeof slot.key !== 'string') continue;
    const sections = slotLayoutOf(layout, slot.key);
    if (sections === null) {
      // A slot with modules but no sound layout: the whole page stays in plain order.
      if (Array.isArray(slot.modules) && slot.modules.length > 0) return null;
      continue;
    }
    all.push(...sections);
  }
  return all.length === 0 ? null : all;
}
