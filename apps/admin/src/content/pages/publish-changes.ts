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

export interface PublishChanges {
  /** The page has never been published: buyers see it for the first time. */
  readonly firstPublish: boolean;
  readonly modules: readonly ModuleChange[];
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
  return { firstPublish: page.published === null, modules, settings: settingChanges(page) };
}
