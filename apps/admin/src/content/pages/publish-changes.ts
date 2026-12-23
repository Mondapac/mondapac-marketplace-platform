import type { Layout, Section } from './layout-types.ts';
import type { PageDetail, Placement, Placements } from './page-types.ts';

// What a publish changes for buyers (page editor design v5, section 7, sample 10): the draft
// compared with the published version, module by module and slot by slot, plus the page settings
// a publish puts live. Read only from the page detail the editor already holds; the API checks
// the draft again when it publishes.

export type ModuleChangeKind = 'added' | 'removed' | 'moved' | 'changed' | 'shown' | 'hidden';

export interface ModuleChange {
  readonly kind: ModuleChangeKind;
  readonly slot: string;
  readonly placement: Placement;
  /** `moved`: its place in the slot now, from 1. */
  readonly position?: number;
  /** `changed`: the top-level settings that differ, in the draft's order. */
  readonly fields?: readonly string[];
}

export type SettingField = 'title' | 'slug' | 'seo' | 'linked' | 'startsAt' | 'endsAt';

export type SectionChangeKind = 'added' | 'removed' | 'moved' | 'changed' | 'shown' | 'hidden';

/** The section settings a change names, plus `modules` when its columns hold other modules. */
export type SectionField =
  | 'preset'
  | 'width'
  | 'background'
  | 'spacing'
  | 'title'
  | 'seeAll'
  | 'showOn'
  | 'onPhones'
  | 'modules';

export interface SectionChange {
  readonly kind: SectionChangeKind;
  readonly slot: string;
  readonly section: Section;
  /** Its place in the slot (from 1): in the draft, or in the published version when removed. */
  readonly position: number;
  /** `changed`: the settings that differ. */
  readonly fields?: readonly SectionField[];
}

export interface PublishChanges {
  /** The page has never been published: buyers see it for the first time. */
  readonly firstPublish: boolean;
  readonly modules: readonly ModuleChange[];
  /**
   * Sections and columns (page editor 2.1). Only a stored draft layout is compared: an implied one
   * (one section per module) changes nothing the module lines do not already say. A published
   * version without a layout is read as one section per module, so arranging modules into
   * sections reads as sections added.
   */
  readonly sections: readonly SectionChange[];
  readonly settings: readonly SettingField[];
}

/** Order-insensitive for object keys, so two equal settings never read as changed. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** The top-level settings of a module that differ between two versions. */
function changedFields(before: Placement, after: Placement): string[] {
  const keys = [
    ...Object.keys(after.config),
    ...Object.keys(before.config).filter((key) => !(key in after.config)),
  ];
  return keys.filter((key) => !same(before.config[key], after.config[key]));
}

/**
 * The positions (in `order`) that keep their order: the longest increasing run of their old
 * places. A module outside it is the one that moved; the others only shifted around it.
 */
function keptInOrder(order: readonly number[]): ReadonlySet<number> {
  const tails: number[] = [];
  const previous: number[] = Array.from({ length: order.length }, () => -1);
  for (let i = 0; i < order.length; i += 1) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (order[tails[middle]!]! < order[i]!) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[i] = tails[low - 1]!;
    tails[low] = i;
  }
  const kept = new Set<number>();
  let at = tails.length > 0 ? tails[tails.length - 1]! : -1;
  while (at >= 0) {
    kept.add(at);
    at = previous[at]!;
  }
  return kept;
}

function slotChanges(
  slot: string,
  before: readonly Placement[],
  after: readonly Placement[],
): ModuleChange[] {
  const changes: ModuleChange[] = [];
  const oldIndex = new Map(before.map((placement, index) => [placement.id, index]));
  const newIds = new Set(after.map((placement) => placement.id));
  const common = after.filter((placement) => oldIndex.has(placement.id));
  const kept = keptInOrder(common.map((placement) => oldIndex.get(placement.id)!));
  const moved = new Set(common.filter((_, index) => !kept.has(index)).map((p) => p.id));
  after.forEach((placement, index) => {
    const old = oldIndex.has(placement.id) ? before[oldIndex.get(placement.id)!]! : null;
    if (old === null) {
      changes.push({ kind: 'added', slot, placement });
      return;
    }
    if (moved.has(placement.id))
      changes.push({ kind: 'moved', slot, placement, position: index + 1 });
    if (old.enabled !== placement.enabled) {
      changes.push({ kind: placement.enabled ? 'shown' : 'hidden', slot, placement });
    }
    const fields = changedFields(old, placement);
    if (fields.length > 0) changes.push({ kind: 'changed', slot, placement, fields });
  });
  for (const placement of before) {
    if (!newIds.has(placement.id)) changes.push({ kind: 'removed', slot, placement });
  }
  return changes;
}

const SECTION_FIELDS: readonly Exclude<SectionField, 'modules'>[] = [
  'preset',
  'width',
  'background',
  'spacing',
  'title',
  'seeAll',
  'showOn',
  'onPhones',
];

function sectionChanges(
  slot: string,
  before: readonly Section[],
  after: readonly Section[],
): SectionChange[] {
  const changes: SectionChange[] = [];
  const oldIndex = new Map(before.map((section, index) => [section.id, index]));
  const newIds = new Set(after.map((section) => section.id));
  const common = after.filter((section) => oldIndex.has(section.id));
  const kept = keptInOrder(common.map((section) => oldIndex.get(section.id)!));
  const moved = new Set(common.filter((_, index) => !kept.has(index)).map((s) => s.id));
  after.forEach((section, index) => {
    const position = index + 1;
    const old = oldIndex.has(section.id) ? before[oldIndex.get(section.id)!]! : null;
    if (old === null) {
      changes.push({ kind: 'added', slot, section, position });
      return;
    }
    if (moved.has(section.id)) changes.push({ kind: 'moved', slot, section, position });
    if (old.shown !== section.shown) {
      changes.push({ kind: section.shown ? 'shown' : 'hidden', slot, section, position });
    }
    const fields: SectionField[] = SECTION_FIELDS.filter((key) => !same(old[key], section[key]));
    if (!same(old.columns, section.columns)) fields.push('modules');
    if (fields.length > 0) changes.push({ kind: 'changed', slot, section, position, fields });
  });
  before.forEach((section, index) => {
    if (!newIds.has(section.id)) {
      changes.push({ kind: 'removed', slot, section, position: index + 1 });
    }
  });
  return changes;
}

/**
 * As buyers saw a page without a layout: one module in one plain column (content width, or narrow
 * on a legal page; either reads as plain here).
 */
const PLAIN: Omit<Section, 'id' | 'columns' | 'width'> = {
  preset: 'one',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
};
const isPlain = (section: Section): boolean =>
  section.columns.length === 1 &&
  section.columns[0]!.modules.length <= 1 &&
  (section.width === 'content' || section.width === 'narrow') &&
  (Object.keys(PLAIN) as (keyof typeof PLAIN)[]).every((key) => same(section[key], PLAIN[key]));

function layoutChanges(page: PageDetail, order: readonly string[]): SectionChange[] {
  // A first publish already lists every module as added.
  if (page.published === null) return [];
  const published = page.published.layout ?? null;
  const draft: Layout | null | undefined = page.draft.layout;
  if (draft === null || draft === undefined || page.draft.layoutStored !== true) {
    // The draft has no layout of its own (a version restored from before sections): buyers lose
    // every section of the published layout that does not look like one plain module.
    if (published === null) return [];
    return order.flatMap((slot) =>
      (published[slot] ?? []).flatMap((section, index) =>
        isPlain(section) ? [] : [{ kind: 'removed' as const, slot, section, position: index + 1 }],
      ),
    );
  }
  return order.flatMap((slot): SectionChange[] => {
    const after = draft[slot] ?? [];
    if (published !== null) return sectionChanges(slot, published[slot] ?? [], after);
    // Arranged for the first time: a section that is not the plain one-module look is new.
    return after.flatMap((section, index) =>
      isPlain(section) ? [] : [{ kind: 'added' as const, slot, section, position: index + 1 }],
    );
  });
}

/** The page settings the publish puts live (the draft's pending settings, when it has some). */
function settingChanges(page: PageDetail): SettingField[] {
  const pending = page.draft.settings;
  if (pending === null) return [];
  const changed: SettingField[] = [];
  if (pending.title !== page.title) changed.push('title');
  if (pending.slug !== undefined && pending.slug !== page.slug) changed.push('slug');
  if (!same(pending.seo, page.seo)) changed.push('seo');
  if (pending.linked !== undefined && !same(pending.linked, page.linked)) changed.push('linked');
  if (pending.startsAt !== undefined && (pending.startsAt ?? null) !== page.startsAt) {
    changed.push('startsAt');
  }
  if (pending.endsAt !== undefined && (pending.endsAt ?? null) !== page.endsAt) {
    changed.push('endsAt');
  }
  return changed;
}

/** What buyers will see change when this draft is published, slot by slot in the page's order. */
export function publishChangesOf(page: PageDetail): PublishChanges {
  const published: Placements = page.published?.placements ?? {};
  const draft = page.draft.placements;
  const order = [
    ...page.slots.map((slot) => slot.key),
    ...Object.keys(draft).filter((key) => !page.slots.some((slot) => slot.key === key)),
  ];
  const modules = order.flatMap((slot) =>
    slotChanges(slot, published[slot] ?? [], draft[slot] ?? []),
  );
  return {
    firstPublish: page.published === null,
    modules,
    sections: layoutChanges(page, order),
    settings: settingChanges(page),
  };
}
