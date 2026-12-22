// Pure changes of a page layout, one per editor action. Each returns the whole next layout (the
// API takes the whole layout in one command), or null when the change is not possible.

import {
  columnCount,
  fitsColumn,
  type Layout,
  type Preset,
  type Section,
  type SectionColumn,
} from './layout-types.ts';

export interface Target {
  readonly slot: string;
  readonly section: number;
  readonly column: number;
  readonly index: number;
}

export interface Located {
  readonly slot: string;
  readonly section: number;
  readonly column: number;
  readonly index: number;
}

export function locate(layout: Layout, id: string): Located | null {
  for (const [slot, sections] of Object.entries(layout)) {
    for (let s = 0; s < sections.length; s += 1) {
      const columns = sections[s]?.columns ?? [];
      for (let c = 0; c < columns.length; c += 1) {
        const index = columns[c]?.modules.indexOf(id) ?? -1;
        if (index >= 0) return { slot, section: s, column: c, index };
      }
    }
  }
  return null;
}

function mapSection(
  layout: Layout,
  slot: string,
  section: number,
  change: (value: Section) => Section,
): Layout {
  const list = layout[slot];
  if (list === undefined || list[section] === undefined) return layout;
  return { ...layout, [slot]: list.map((value, i) => (i === section ? change(value) : value)) };
}

/** Takes a module out of its column and puts it at the target (the target counts after removal). */
export function moveModule(
  layout: Layout,
  id: string,
  target: Target,
  canHold: (module: string, slot: string) => boolean = () => true,
  moduleOf: (id: string) => string = () => '',
): Layout | null {
  const from = locate(layout, id);
  if (from === null) return null;
  const to = layout[target.slot]?.[target.section];
  if (to === undefined || to.columns[target.column] === undefined) return null;
  const module = moduleOf(id);
  if (
    module !== '' &&
    (!canHold(module, target.slot) || !fitsColumn(module, to.preset, target.column))
  ) {
    return null;
  }
  const without = (section: Section): Section => ({
    ...section,
    columns: section.columns.map((column, c) =>
      section === layout[from.slot]?.[from.section] && c === from.column
        ? { modules: column.modules.filter((value) => value !== id) }
        : column,
    ),
  });
  let next: Layout = mapSection(layout, from.slot, from.section, without);
  next = mapSection(next, target.slot, target.section, (section) => ({
    ...section,
    columns: section.columns.map((column, c) => {
      if (c !== target.column) return column;
      const modules = [...column.modules];
      modules.splice(Math.min(target.index, modules.length), 0, id);
      return { modules };
    }),
  }));
  return next;
}

/** Moves a section within its slot, or to another slot's end/position. */
export function moveSection(layout: Layout, slot: string, from: number, to: number): Layout | null {
  const list = layout[slot];
  if (list === undefined || list[from] === undefined || to < 0 || to >= list.length) return null;
  if (from === to) return layout;
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item === undefined) return null;
  next.splice(to, 0, item);
  return { ...layout, [slot]: next };
}

export function updateSection(
  layout: Layout,
  slot: string,
  section: number,
  patch: Partial<Omit<Section, 'id' | 'columns'>>,
): Layout {
  return mapSection(layout, slot, section, (value) => ({ ...value, ...patch }));
}

/** Changes the preset. Fewer columns: the modules of the removed ones go to the last kept column. */
export function setPreset(
  layout: Layout,
  slot: string,
  section: number,
  preset: Preset,
  moduleOf: (id: string) => string = () => '',
): Layout | null {
  const current = layout[slot]?.[section];
  if (current === undefined) return null;
  const count = columnCount(preset);
  const kept: SectionColumn[] = current.columns
    .slice(0, count)
    .map((c) => ({ modules: [...c.modules] }));
  while (kept.length < count) kept.push({ modules: [] });
  const last = kept[count - 1];
  if (last === undefined) return null;
  const extra = current.columns.slice(count).flatMap((c) => c.modules);
  kept[count - 1] = { modules: [...last.modules, ...extra] };
  // A module that no longer fits its column refuses the change; the editor says which one.
  for (let c = 0; c < kept.length; c += 1) {
    for (const id of kept[c]?.modules ?? []) {
      const module = moduleOf(id);
      if (module !== '' && !fitsColumn(module, preset, c)) return null;
    }
  }
  const width = preset === 'one' || current.width !== 'narrow' ? current.width : 'content';
  return mapSection(layout, slot, section, (value) => ({
    ...value,
    preset,
    width,
    columns: kept,
  }));
}

/** The module that stops a preset change, if any. */
export function blockingModule(
  layout: Layout,
  slot: string,
  section: number,
  preset: Preset,
  moduleOf: (id: string) => string,
): string | null {
  const current = layout[slot]?.[section];
  if (current === undefined) return null;
  const count = columnCount(preset);
  for (let c = 0; c < current.columns.length; c += 1) {
    const target = Math.min(c, count - 1);
    for (const id of current.columns[c]?.modules ?? []) {
      const module = moduleOf(id);
      if (module !== '' && !fitsColumn(module, preset, target)) return module;
    }
  }
  return null;
}

export const newSection = (id: string, preset: Preset = 'one'): Section => ({
  id,
  preset,
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
  columns: Array.from({ length: columnCount(preset) }, () => ({ modules: [] })),
});

export function addSection(layout: Layout, slot: string, section: Section, at?: number): Layout {
  const list = [...(layout[slot] ?? [])];
  list.splice(at === undefined ? list.length : Math.min(at, list.length), 0, section);
  return { ...layout, [slot]: list };
}

/** Only an empty section can be removed here: its modules are removed one by one first. */
export function removeSection(layout: Layout, slot: string, section: number): Layout | null {
  const list = layout[slot];
  const value = list?.[section];
  if (list === undefined || value === undefined) return null;
  if (value.columns.some((c) => c.modules.length > 0)) return null;
  return { ...layout, [slot]: list.filter((_, i) => i !== section) };
}

/** Every destination a module may be moved to, in page order, with the reason a column is closed. */
export interface Destination {
  readonly slot: string;
  readonly section: number;
  readonly column: number;
  readonly sectionId: string;
  readonly fits: boolean;
  readonly full: boolean;
}

export function destinations(
  layout: Layout,
  module: string,
  canHold: (module: string, slot: string) => boolean,
  maxPerColumn: number,
): readonly Destination[] {
  const out: Destination[] = [];
  for (const [slot, sections] of Object.entries(layout)) {
    sections.forEach((section, s) => {
      section.columns.forEach((column, c) => {
        out.push({
          slot,
          section: s,
          column: c,
          sectionId: section.id,
          fits: canHold(module, slot) && fitsColumn(module, section.preset, c),
          full: column.modules.length >= maxPerColumn,
        });
      });
    });
  }
  return out;
}
