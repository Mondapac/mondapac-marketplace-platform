import { indexOf, nameOf } from './tree-model.ts';
import type { CategoryRow } from './types.ts';

// The pure part of Move, Merge and Archive (categories C4b): the reason rule and the targets a
// category may be moved or merged to. The API checks every rule again; this only keeps the
// obviously wrong choices out of the picker.

export const REASON_MIN = 10;
export const REASON_MAX = 500;
/** The target value of "Top level (department)". */
export const TOP = 'top';

export type RestructureKind = 'move' | 'merge' | 'archive';

/** The reason as it is sent: without the spaces around it. Its length is what the rule counts. */
export const reasonOf = (text: string): string => text.trim();

export type ReasonState = 'ok' | 'short' | 'long';
export function checkReason(text: string): ReasonState {
  const length = reasonOf(text).length;
  return length < REASON_MIN ? 'short' : length > REASON_MAX ? 'long' : 'ok';
}

/** The id of the category and of everything below it. */
export function subtreeIds(rows: readonly CategoryRow[], id: string): ReadonlySet<string> {
  const { children } = indexOf(rows);
  const out = new Set<string>([id]);
  const walk = (parent: string): void => {
    for (const child of children.get(parent) ?? []) {
      if (out.has(child.id)) continue;
      out.add(child.id);
      walk(child.id);
    }
  };
  walk(id);
  return out;
}

/** The categories a target may be: not the category itself or anything below it, not merged or archived. */
export function targetRows(rows: readonly CategoryRow[], id: string): readonly CategoryRow[] {
  const excluded = subtreeIds(rows, id);
  return rows.filter(
    (row) => !excluded.has(row.id) && (row.status === 'active' || row.status === 'hidden'),
  );
}

/** Targets that match the typed words (name in any language, or URL name), in tree order. */
export function filterTargets(
  rows: readonly CategoryRow[],
  typed: string,
  locale: string,
): readonly CategoryRow[] {
  const needle = typed.trim().toLocaleLowerCase();
  if (needle === '') return rows;
  return rows.filter(
    (row) =>
      nameOf(row, locale).toLocaleLowerCase().includes(needle) ||
      row.slug.toLocaleLowerCase().includes(needle) ||
      row.names.some((entry) => entry.name.toLocaleLowerCase().includes(needle)),
  );
}

/** Products sit on level 3 and below (api domain `LOWEST_PRODUCT_LEVEL`); the API checks it again. */
const LOWEST_PRODUCT_LEVEL = 3;

/** Why a target cannot take the category. `max` is the Market's deepest level. */
export type TargetReason =
  | { readonly code: 'current-parent' }
  | { readonly code: 'too-deep'; readonly max: number }
  | { readonly code: 'products-upper'; readonly total: number };

const isLive = (row: CategoryRow): boolean => row.status === 'active' || row.status === 'hidden';

/**
 * The targets that are listed but cannot be chosen, with the reason (keyed by category id, or
 * `TOP`). Mirrors the API's plan for Move and Merge: the current parent, a subtree that would pass
 * `maxDepth`, products that would sit on level 1 or 2. The API checks every rule again; with no
 * `maxDepth` the depth rule is left to the API.
 */
export function targetReasons(
  rows: readonly CategoryRow[],
  source: CategoryRow,
  kind: 'move' | 'merge',
  maxDepth: number | undefined,
): ReadonlyMap<string, TargetReason> {
  const inside = subtreeIds(rows, source.id);
  const subtree = rows.filter((row) => inside.has(row.id) && row.id !== source.id && isLive(row));
  const height = subtree.reduce((most, row) => Math.max(most, row.depth - source.depth), 0);
  const out = new Map<string, TargetReason>();
  const check = (key: string, targetLevel: number): void => {
    // The level the category lands on: under the target for a move, the target's own for a merge.
    const landing = kind === 'move' ? targetLevel + 1 : targetLevel;
    if (maxDepth !== undefined && landing + height > maxDepth) {
      out.set(key, { code: 'too-deep', max: maxDepth });
      return;
    }
    const shift = landing - (source.depth + 1);
    let total =
      source.depth + 1 + shift < LOWEST_PRODUCT_LEVEL ? source.counts.liveProductsDirect : 0;
    for (const row of subtree) {
      if (row.depth + 1 + shift < LOWEST_PRODUCT_LEVEL) total += row.counts.liveProductsDirect;
    }
    if (total > 0) out.set(key, { code: 'products-upper', total });
  };
  if (kind === 'move') {
    if (source.parentId === null) out.set(TOP, { code: 'current-parent' });
    else check(TOP, 0);
  }
  for (const row of targetRows(rows, source.id)) {
    if (kind === 'move' && row.id === source.parentId) out.set(row.id, { code: 'current-parent' });
    else check(row.id, row.depth + 1);
  }
  return out;
}

/** The names from the department down to `id` (empty for an unknown id). */
export function pathNames(
  rows: readonly CategoryRow[],
  id: string | null,
  locale: string,
): readonly string[] {
  const { byId } = indexOf(rows);
  const out: string[] = [];
  let at = id === null ? undefined : byId.get(id);
  while (at !== undefined && out.length <= rows.length) {
    out.unshift(nameOf(at, locale));
    at = at.parentId === null ? undefined : byId.get(at.parentId);
  }
  return out;
}

/**
 * Where dropping `id` on `overId` puts it among its live siblings (0-based), or null when it stays
 * (same row, different parent, or not live). The place of the row it is dropped on is the place it
 * takes, moving up or down.
 */
export function dropIndex(rows: readonly CategoryRow[], id: string, overId: string): number | null {
  if (id === overId) return null;
  const { byId, children } = indexOf(rows);
  const row = byId.get(id);
  const over = byId.get(overId);
  if (row === undefined || over === undefined || row.parentId !== over.parentId) return null;
  const live = (children.get(row.parentId) ?? []).filter(isLive);
  const at = live.findIndex((entry) => entry.id === overId);
  return at < 0 || !live.some((entry) => entry.id === id) ? null : at;
}

/** The place of `id` among its live siblings, and how many there are. */
export function placeOf(
  rows: readonly CategoryRow[],
  id: string,
): { readonly index: number; readonly total: number } | null {
  const { byId, children } = indexOf(rows);
  const row = byId.get(id);
  if (row === undefined) return null;
  const live = (children.get(row.parentId) ?? []).filter(isLive);
  const index = live.findIndex((entry) => entry.id === id);
  return index < 0 ? null : { index, total: live.length };
}
