import {
  at,
  closedObject,
  isRecord,
  oneOf,
  problem,
  sitePath,
  text,
  uuid,
  type Problems,
} from './fields';
import type { ModuleKey } from './modules';
import { MAX_MODULES_PER_SLOT, type TemplateDefinition } from './templates';
import {
  MAX_MODULES_PER_PAGE,
  readPlacements,
  type Placement,
  type Placements,
} from './placements';

// Sections and columns of a page version (page editor design v5, section 3, model B; john's Q1,
// 22 Dec 2026). Each `modules` slot of a template holds an ordered list of sections; a section
// has a ready-made column preset and a few settings, and each column names placement ids. The
// modules themselves stay in `placements`: the layout only arranges them, and `placements` is
// always derived from it here, in the same function as the layout, so the two never disagree. No
// layout means the page as it was before: every module its own one-column section.

export const SECTION_PRESETS = [
  'one',
  'halves',
  'two-thirds-one-third',
  'one-third-two-thirds',
  'thirds',
  'quarters',
] as const;
export type SectionPreset = (typeof SECTION_PRESETS)[number];

/** Each preset's column widths, in twelfths of the section. */
export const PRESET_COLUMNS: Readonly<Record<SectionPreset, readonly number[]>> = {
  one: [12],
  halves: [6, 6],
  'two-thirds-one-third': [8, 4],
  'one-third-two-thirds': [4, 8],
  thirds: [4, 4, 4],
  quarters: [3, 3, 3, 3],
};

export const SECTION_WIDTHS = ['full', 'content', 'narrow'] as const;
export type SectionWidth = (typeof SECTION_WIDTHS)[number];
/** Keys of the Appearance palette only, so text contrast stays tested (design section 3). */
export const SECTION_BACKGROUNDS = ['none', 'tint', 'brand'] as const;
export const SECTION_SPACINGS = ['compact', 'normal', 'roomy'] as const;
export const SECTION_SHOW_ON = ['all', 'desktop', 'phone'] as const;
export const SECTION_ON_PHONES = ['stack', 'two-per-row', 'swipe'] as const;

export const MODULE_WIDTHS = ['quarter', 'third', 'half', 'two-thirds', 'full'] as const;
export type ModuleWidth = (typeof MODULE_WIDTHS)[number];
const WIDTH_TWELFTHS: Readonly<Record<ModuleWidth, number>> = {
  quarter: 3,
  third: 4,
  half: 6,
  'two-thirds': 8,
  full: 12,
};

/**
 * The narrowest column each module fits (design section 4, "Layout inside the module"). The same
 * values are in packages/ui/src/storefront-modules/registry.json, which the admin panel and the
 * buyer site read; module-registry.spec turns any difference red.
 */
export const MODULE_MIN_WIDTH: Readonly<Record<ModuleKey, ModuleWidth>> = {
  banner: 'quarter',
  'category-circles': 'full',
  'sellers-near-you': 'half',
  'product-shelf': 'two-thirds',
  'info-strip': 'half',
  'text-block': 'third',
  'image-text': 'half',
  faq: 'half',
  'brand-header': 'full',
  'product-spotlight': 'half',
  showcase: 'half',
  tiles: 'half',
  slider: 'half',
  'plan-cards': 'two-thirds',
  'plan-comparison': 'two-thirds',
  'my-membership': 'half',
  'plan-calculator': 'half',
  'nav-link': 'full',
  'nav-category': 'full',
};

/** Modules a phone may show as a swipe row. */
const SWIPE_MODULES: readonly ModuleKey[] = ['banner', 'tiles'];

export const MAX_SECTIONS_PER_PAGE = 20;
export const MAX_COLUMN_MODULES = 3;
/** A slot that comes before the page's fixed block holds at most this many sections. */
export const MAX_SECTIONS_ABOVE_FIXED = 2;
export const MAX_SECTION_TITLE = 80;
export const MAX_LAYOUT_BYTES = 64 * 1024;

export interface Section {
  readonly id: string;
  readonly preset: SectionPreset;
  readonly width: SectionWidth;
  readonly background: (typeof SECTION_BACKGROUNDS)[number];
  readonly spacing: (typeof SECTION_SPACINGS)[number];
  readonly title: string | null;
  readonly seeAll: { readonly path: string } | null;
  readonly showOn: (typeof SECTION_SHOW_ON)[number];
  readonly onPhones: (typeof SECTION_ON_PHONES)[number];
  readonly shown: boolean;
  readonly columns: readonly { readonly modules: readonly string[] }[];
}

export type Layout = Readonly<Record<string, readonly Section[]>>;

/** What a page's layout may hold: answered to the admin as `layoutRules`. */
export interface LayoutRules {
  readonly maxColumns: number;
  readonly widths: readonly SectionWidth[];
  readonly maxSections: number;
  readonly maxSectionsBySlot: Readonly<Record<string, number>>;
  readonly maxModulesPerColumn: number;
  readonly maxModules: number;
}

/**
 * The layout rules of a page (design section 4, "which page has which freedom"), or null for a
 * page that takes no layout (navigation, locked pages). Product, cart and search are one column;
 * a legal page is narrow text only; a slot before the page's fixed block holds at most two
 * sections so the products do not move down.
 */
export function layoutRulesOf(template: TemplateDefinition, legal: boolean): LayoutRules | null {
  if (template.layout === 'none' || !template.slots.some((slot) => slot.kind === 'modules')) {
    return null;
  }
  const firstFixed = template.slots.findIndex((slot) => slot.kind === 'fixed');
  const maxSectionsBySlot: Record<string, number> = {};
  if (firstFixed > 0) {
    template.slots.slice(0, firstFixed).forEach((slot) => {
      if (slot.kind === 'modules') maxSectionsBySlot[slot.key] = MAX_SECTIONS_ABOVE_FIXED;
    });
  }
  const single = legal || template.layout === 'single';
  return {
    maxColumns: single ? 1 : 4,
    widths: legal ? ['narrow'] : SECTION_WIDTHS,
    maxSections: MAX_SECTIONS_PER_PAGE,
    maxSectionsBySlot,
    maxModulesPerColumn: MAX_COLUMN_MODULES,
    maxModules: MAX_MODULES_PER_PAGE,
  };
}

const modulesSlots = (template: TemplateDefinition) =>
  template.slots.filter((slot) => slot.kind === 'modules');

/** A one-column section holding one module, with the defaults (an implied or a new section). */
export const singleSection = (id: string, placementId: string, legal = false): Section => ({
  id,
  preset: 'one',
  width: legal ? 'narrow' : 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
  columns: [{ modules: [placementId] }],
});

/**
 * The layout of a version that has none stored: every module its own one-column section, in slot
 * order. The section id is the placement id, so converting it keeps stable section ids.
 */
export function impliedLayout(
  template: TemplateDefinition,
  placements: Placements,
  legal = false,
): Layout {
  const out: Record<string, Section[]> = {};
  for (const slot of modulesSlots(template)) {
    out[slot.key] = (placements[slot.key] ?? []).map((entry) =>
      singleSection(entry.id, entry.id, legal),
    );
  }
  return Object.freeze(out);
}

/** The JSON value stored in `page_versions.layout`. */
export const storedLayout = (layout: Layout): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(layout).map(([slot, sections]) => [
      slot,
      sections.map((section) => ({
        id: section.id,
        preset: section.preset,
        width: section.width,
        background: section.background,
        spacing: section.spacing,
        title: section.title,
        seeAll: section.seeAll,
        showOn: section.showOn,
        onPhones: section.onPhones,
        shown: section.shown,
        columns: section.columns.map((column) => ({ modules: [...column.modules] })),
      })),
    ]),
  );

const SECTION_FIELDS = [
  'id',
  'preset',
  'width',
  'background',
  'spacing',
  'title',
  'seeAll',
  'showOn',
  'onPhones',
  'shown',
  'columns',
] as const;

/** One section's own fields (not yet its modules): null when any is wrong. */
function parseSection(problems: Problems, path: string, value: unknown): Section | null {
  const before = problems.length;
  if (!closedObject(problems, path, value, SECTION_FIELDS)) return null;
  const id = uuid(problems, at(path, 'id'), value.id);
  const preset = oneOf(problems, at(path, 'preset'), value.preset, SECTION_PRESETS);
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T | null =>
    value[key] === undefined ? fallback : oneOf(problems, at(path, key), value[key], allowed);
  const width = pick('width', SECTION_WIDTHS, 'content');
  const background = pick('background', SECTION_BACKGROUNDS, 'none');
  const spacing = pick('spacing', SECTION_SPACINGS, 'normal');
  const showOn = pick('showOn', SECTION_SHOW_ON, 'all');
  const onPhones = pick('onPhones', SECTION_ON_PHONES, 'stack');
  const title = text(problems, at(path, 'title'), value.title, MAX_SECTION_TITLE, true);
  let seeAll: { path: string } | null = null;
  if (value.seeAll !== undefined && value.seeAll !== null) {
    const seePath = at(path, 'seeAll');
    if (closedObject(problems, seePath, value.seeAll, ['path'])) {
      const target = value.seeAll.path;
      // Only a page of the site itself, never another site (Hassan checks this rule).
      if (typeof target !== 'string' || !sitePath(target) || target.includes('?')) {
        problem(problems, at(seePath, 'path'), target === undefined ? 'required' : 'format');
      } else seeAll = { path: target };
    }
    if (title === null) problem(problems, at(path, 'title'), 'needs-title');
  }
  let shown = true;
  if (value.shown !== undefined) {
    if (typeof value.shown === 'boolean') shown = value.shown;
    else problem(problems, at(path, 'shown'), 'type');
  }
  const columnsPath = at(path, 'columns');
  const columns: { modules: string[] }[] = [];
  if (!Array.isArray(value.columns)) {
    problem(problems, columnsPath, value.columns === undefined ? 'required' : 'type');
  } else {
    value.columns.forEach((column, index) => {
      const columnPath = at(columnsPath, index);
      if (!closedObject(problems, columnPath, column, ['modules'])) return;
      const ids = column.modules;
      if (!Array.isArray(ids) || ids.some((entry) => typeof entry !== 'string')) {
        problem(problems, at(columnPath, 'modules'), ids === undefined ? 'required' : 'type');
        return;
      }
      columns.push({ modules: ids as string[] });
    });
    if (preset !== null && value.columns.length !== PRESET_COLUMNS[preset].length) {
      problem(problems, columnsPath, 'columns-mismatch');
    }
  }
  if (preset !== null && width === 'narrow' && preset !== 'one') {
    problem(problems, at(path, 'width'), 'not-offered');
  }
  if (
    problems.length > before ||
    id === null ||
    preset === null ||
    width === null ||
    background === null ||
    spacing === null ||
    showOn === null ||
    onPhones === null
  ) {
    return null;
  }
  return {
    id,
    preset,
    width,
    background,
    spacing,
    title,
    seeAll,
    showOn,
    onPhones,
    shown,
    columns,
  };
}

/** Every placement of the version, by id, with the slot it is in now. */
function placementsById(placements: Placements): Map<string, Placement> {
  const out = new Map<string, Placement>();
  for (const list of Object.values(placements)) for (const entry of list) out.set(entry.id, entry);
  return out;
}

/** The placements of a layout: per slot, sections in order, columns in order, modules in order. */
function derived(template: TemplateDefinition, layout: Layout, byId: Map<string, Placement>) {
  const out: Record<string, Placement[]> = {};
  for (const slot of modulesSlots(template)) {
    out[slot.key] = (layout[slot.key] ?? []).flatMap((section) =>
      section.columns.flatMap((column) => column.modules.map((id) => byId.get(id)!)),
    );
  }
  return Object.freeze(out) as Placements;
}

export type LayoutChange =
  | { readonly ok: true; readonly layout: Layout; readonly placements: Placements }
  | { readonly ok: false; readonly problems: Problems };

/**
 * Checks a whole layout sent by the admin against the template, the page's rules and the draft's
 * placements, and derives the placements from it. It must name every placement exactly once; a
 * module may move to another slot only if that slot allows it and has room.
 */
export function applyLayout(
  template: TemplateDefinition,
  rules: LayoutRules,
  placements: Placements,
  input: unknown,
): LayoutChange {
  const problems: Problems = [];
  const slots = modulesSlots(template);
  if (
    !closedObject(
      problems,
      'layout',
      input,
      slots.map((slot) => slot.key),
    )
  ) {
    return { ok: false, problems };
  }
  const byId = placementsById(placements);
  const seenIds = new Set<string>();
  const seenSections = new Set<string>();
  const layout: Record<string, Section[]> = {};
  let sectionCount = 0;
  for (const slot of slots) {
    const slotPath = at('layout', slot.key);
    const raw = input[slot.key] === undefined ? [] : input[slot.key];
    if (!Array.isArray(raw)) {
      problem(problems, slotPath, 'type');
      continue;
    }
    sectionCount += raw.length;
    const cap = rules.maxSectionsBySlot[slot.key];
    if (cap !== undefined && raw.length > cap) problem(problems, slotPath, 'too-many-sections');
    const sections: Section[] = [];
    let slotModules = 0;
    raw.forEach((entry, index) => {
      const path = at(slotPath, index);
      const section = parseSection(problems, path, entry);
      if (section === null) return;
      if (seenSections.has(section.id)) problem(problems, at(path, 'id'), 'duplicate');
      seenSections.add(section.id);
      const shares = PRESET_COLUMNS[section.preset];
      if (shares.length > rules.maxColumns) problem(problems, at(path, 'preset'), 'not-offered');
      if (!rules.widths.includes(section.width))
        problem(problems, at(path, 'width'), 'not-offered');
      const kinds: ModuleKey[] = [];
      section.columns.forEach((column, columnIndex) => {
        const columnPath = at(at(path, 'columns'), columnIndex);
        if (column.modules.length > rules.maxModulesPerColumn) {
          problem(problems, at(columnPath, 'modules'), 'column-full');
        }
        column.modules.forEach((id, moduleIndex) => {
          const modulePath = at(at(columnPath, 'modules'), moduleIndex);
          const placement = byId.get(id);
          if (placement === undefined) {
            problem(problems, modulePath, 'unknown-placement');
            return;
          }
          if (seenIds.has(id)) {
            problem(problems, modulePath, 'duplicate');
            return;
          }
          seenIds.add(id);
          slotModules += 1;
          kinds.push(placement.module);
          if (!slot.modules.includes(placement.module)) {
            problem(problems, modulePath, 'not-allowed-in-slot');
          } else if (
            (shares[columnIndex] ?? 0) < WIDTH_TWELFTHS[MODULE_MIN_WIDTH[placement.module]]
          ) {
            problem(problems, modulePath, 'too-narrow');
          }
        });
      });
      if (section.onPhones === 'swipe' && kinds.some((kind) => !SWIPE_MODULES.includes(kind))) {
        problem(problems, at(path, 'onPhones'), 'swipe-needs-banners');
      }
      sections.push(section);
    });
    if (slotModules > Math.min(slot.max, MAX_MODULES_PER_SLOT)) {
      problem(problems, slotPath, 'slot-full');
    }
    layout[slot.key] = sections;
  }
  if (sectionCount > rules.maxSections) problem(problems, 'layout', 'too-many-sections');
  // Only once the sections themselves pass: a refused section's modules are not counted as seen.
  if (problems.length === 0 && [...byId.keys()].some((id) => !seenIds.has(id))) {
    problem(problems, 'layout', 'missing-placement');
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, layout: Object.freeze(layout), placements: derived(template, layout, byId) };
}

/**
 * Reads a stored layout back against the version's placements as they are now (read through
 * `readPlacements`). A section whose own fields no longer pass is replaced by plain one-column
 * sections of its modules; an id that is unknown or seen twice is left out; a placement the
 * layout misses gets its own section at the end of its slot. So a layout is never served
 * unchecked, and every placement appears exactly once.
 */
export function readLayout(
  template: TemplateDefinition,
  stored: unknown,
  placements: Placements,
  legal = false,
): Layout | null {
  if (!isRecord(stored)) return null;
  const out: Record<string, Section[]> = {};
  const seen = new Set<string>();
  const seenSections = new Set<string>();
  for (const slot of modulesSlots(template)) {
    const inSlot = new Set((placements[slot.key] ?? []).map((entry) => entry.id));
    const keep = (id: string) => inSlot.has(id) && !seen.has(id) && (seen.add(id), true);
    const raw = Array.isArray(stored[slot.key]) ? (stored[slot.key] as unknown[]) : [];
    const sections: Section[] = [];
    for (const entry of raw) {
      const section = parseSection([], '', entry);
      if (section === null || seenSections.has(section.id)) {
        const ids = isRecord(entry) && Array.isArray(entry.columns) ? entry.columns : [];
        for (const column of ids) {
          const list = isRecord(column) && Array.isArray(column.modules) ? column.modules : [];
          for (const id of list) {
            if (typeof id === 'string' && keep(id)) sections.push(singleSection(id, id, legal));
          }
        }
        continue;
      }
      seenSections.add(section.id);
      sections.push({
        ...section,
        columns: section.columns.map((column) => ({ modules: column.modules.filter(keep) })),
      });
    }
    for (const entry of placements[slot.key] ?? []) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        sections.push(singleSection(entry.id, entry.id, legal));
      }
    }
    out[slot.key] = sections;
  }
  return Object.freeze(out);
}

/** The placements in the order of `layout` (the read-back placements put in layout order). */
export const placementsOf = (
  template: TemplateDefinition,
  layout: Layout,
  placements: Placements,
): Placements => derived(template, layout, placementsById(placements));

export interface LayoutTarget {
  readonly sectionId: string;
  readonly column: number;
  /** 0-based inside the column; absent: at the end. */
  readonly index?: number;
}

export function parseTarget(problems: Problems, value: unknown): LayoutTarget | null {
  if (!closedObject(problems, 'target', value, ['sectionId', 'column', 'index'])) return null;
  const sectionId = uuid(problems, 'target.sectionId', value.sectionId);
  const column = value.column;
  const index = value.index;
  if (typeof column !== 'number' || !Number.isInteger(column) || column < 0 || column > 3) {
    problem(problems, 'target.column', column === undefined ? 'required' : 'range');
  }
  if (index !== undefined && (typeof index !== 'number' || !Number.isInteger(index) || index < 0)) {
    problem(problems, 'target.index', 'range');
  }
  return sectionId === null || problems.length > 0
    ? null
    : { sectionId, column: column as number, index: index as number | undefined };
}

/**
 * The layout once a new placement is added to `slotKey`: into `target`, or else as a new
 * one-column section (id `sectionId`) before the section that holds the slot's module at
 * `position`, or at the end. The result is checked again by {@link applyLayout}.
 */
export function layoutWithAdded(
  layout: Layout,
  slotKey: string,
  placementId: string,
  where: { readonly target?: LayoutTarget; readonly position?: number; readonly sectionId: string },
  legal = false,
): { readonly ok: true; readonly layout: Layout } | { readonly ok: false; readonly path: string } {
  const sections = [...(layout[slotKey] ?? [])];
  if (where.target !== undefined) {
    const { target } = where;
    const index = sections.findIndex((section) => section.id === target.sectionId);
    if (index < 0) return { ok: false, path: 'target.sectionId' };
    const section = sections[index]!;
    const column = section.columns[target.column];
    if (column === undefined) return { ok: false, path: 'target.column' };
    const modules = [...column.modules];
    if (target.index !== undefined && target.index > modules.length) {
      return { ok: false, path: 'target.index' };
    }
    modules.splice(target.index ?? modules.length, 0, placementId);
    const columns = section.columns.map((entry, i) => (i === target.column ? { modules } : entry));
    sections[index] = { ...section, columns };
    return { ok: true, layout: { ...layout, [slotKey]: sections } };
  }
  const fresh = singleSection(where.sectionId, placementId, legal);
  let before = sections.length;
  if (where.position !== undefined) {
    let seen = 0;
    const found = sections.findIndex((section) => {
      const size = section.columns.reduce((sum, column) => sum + column.modules.length, 0);
      seen += size;
      return seen > where.position!;
    });
    if (found >= 0) before = found;
  }
  sections.splice(before, 0, fresh);
  return { ok: true, layout: { ...layout, [slotKey]: sections } };
}

/** The layout without `placementId`; a one-column section left empty goes too. */
export function layoutWithout(layout: Layout, placementId: string): Layout {
  return Object.fromEntries(
    Object.entries(layout).map(([slot, sections]) => [
      slot,
      sections.flatMap((section) => {
        if (!section.columns.some((column) => column.modules.includes(placementId))) {
          return [section];
        }
        const columns = section.columns.map((column) => ({
          modules: column.modules.filter((id) => id !== placementId),
        }));
        const empty = columns.every((column) => column.modules.length === 0);
        return empty && columns.length === 1 ? [] : [{ ...section, columns }];
      }),
    ]),
  );
}

/** Placement ids of every shown section, in order (what a buyer may see). */
export function shownPlacementIds(layout: Layout): Set<string> {
  const out = new Set<string>();
  for (const sections of Object.values(layout)) {
    for (const section of sections) {
      if (!section.shown) continue;
      for (const column of section.columns) for (const id of column.modules) out.add(id);
    }
  }
  return out;
}

/**
 * Publish problems of a layout: a shown section with no switched-on module (design section 10,
 * "“Main” needs at least one visible module before you publish").
 */
export function layoutPublishProblems(layout: Layout, placements: Placements): Problems {
  const enabled = new Set(
    Object.values(placements)
      .flat()
      .filter((entry) => entry.enabled)
      .map((entry) => entry.id),
  );
  const problems: Problems = [];
  for (const [slot, sections] of Object.entries(layout)) {
    sections.forEach((section, index) => {
      if (!section.shown) return;
      const any = section.columns.some((column) => column.modules.some((id) => enabled.has(id)));
      if (!any) problem(problems, at(at('layout', slot), index), 'section-empty');
    });
  }
  return problems;
}

/** A section as a buyer reads it: no `shown` (hidden ones are left out) and switched-on ids only. */
export interface ServedSection {
  readonly id: string;
  readonly preset: SectionPreset;
  readonly width: SectionWidth;
  readonly background: Section['background'];
  readonly spacing: Section['spacing'];
  readonly title: string | null;
  readonly seeAll: { readonly path: string } | null;
  readonly showOn: Section['showOn'];
  readonly onPhones: Section['onPhones'];
  readonly columns: readonly { readonly modules: readonly string[] }[];
}

export function servedLayout(
  layout: Layout,
  placements: Placements,
): Readonly<Record<string, readonly ServedSection[]>> {
  const enabled = new Set(
    Object.values(placements)
      .flat()
      .filter((entry) => entry.enabled)
      .map((entry) => entry.id),
  );
  return Object.fromEntries(
    Object.entries(layout).map(([slot, sections]) => [
      slot,
      sections
        .filter((section) => section.shown)
        .map((section): ServedSection => ({
          id: section.id,
          preset: section.preset,
          width: section.width,
          background: section.background,
          spacing: section.spacing,
          title: section.title,
          seeAll: section.seeAll,
          showOn: section.showOn,
          onPhones: section.onPhones,
          columns: section.columns.map((column) => ({
            modules: column.modules.filter((id) => enabled.has(id)),
          })),
        })),
    ]),
  );
}

export const sectionCount = (layout: Layout): number =>
  Object.values(layout).reduce((sum, sections) => sum + sections.length, 0);

/** Size check of a layout about to be stored. */
export const layoutTooLarge = (layout: Layout): boolean =>
  Buffer.byteLength(JSON.stringify(storedLayout(layout)), 'utf8') > MAX_LAYOUT_BYTES;

export { MAX_MODULES_PER_PAGE };

/** A version's modules and layout as read back, with what a buyer may see. */
export interface VersionContent {
  /** In layout order when there is a layout. */
  readonly placements: Placements;
  /** The stored layout, re-checked; null: none (one column, as before). */
  readonly layout: Layout | null;
  /** With a layout: the placement ids of its shown sections; else undefined (all). */
  readonly shown: ReadonlySet<string> | undefined;
  /** Placements left out because they no longer fit the template. */
  readonly dropped: number;
}

export function readContent(
  template: TemplateDefinition,
  stored: { readonly placements: unknown; readonly layout: unknown },
  legal = false,
): VersionContent {
  const { placements, dropped } = readPlacements(template, stored.placements);
  const layout =
    layoutRulesOf(template, legal) === null
      ? null
      : readLayout(template, stored.layout, placements, legal);
  if (layout === null) return { placements, layout: null, shown: undefined, dropped };
  return {
    placements: placementsOf(template, layout, placements),
    layout,
    shown: shownPlacementIds(layout),
    dropped,
  };
}
