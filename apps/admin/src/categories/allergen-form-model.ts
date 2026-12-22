import type { AllergenPresetLists } from './types.ts';

// The pure part of the allergen starting-point form: two rows (Contains, May contain), a code in
// one row only, groups as shortcuts (Tree nuts) that are never stored. Lists keep the Market's
// order. An allergen that is in neither row is "not recorded", never "None".

export type AllergenRow = 'contains' | 'may-contain';

export interface Draft {
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
}

export const EMPTY: Draft = { contains: [], mayContain: [] };

export const draftOf = (lists: AllergenPresetLists): Draft => ({
  contains: lists.contains,
  mayContain: lists.mayContain,
});

export const isEmpty = (draft: Draft): boolean =>
  draft.contains.length === 0 && draft.mayContain.length === 0;

export const sameDraft = (a: Draft, b: Draft): boolean =>
  a.contains.length === b.contains.length &&
  a.mayContain.length === b.mayContain.length &&
  a.contains.every((code, i) => code === b.contains[i]) &&
  a.mayContain.every((code, i) => code === b.mayContain[i]);

const inOrder = (offered: readonly string[], codes: ReadonlySet<string>): string[] =>
  offered.filter((code) => codes.has(code));

export const listOf = (draft: Draft, row: AllergenRow): readonly string[] =>
  row === 'contains' ? draft.contains : draft.mayContain;

/** Codes in `draft` the Market no longer offers are dropped. */
export function cut(draft: Draft, offered: readonly string[]): Draft {
  const keep = new Set(offered);
  return {
    contains: draft.contains.filter((code) => keep.has(code)),
    mayContain: draft.mayContain.filter((code) => keep.has(code)),
  };
}

export interface Move {
  readonly code: string;
  /** The row the code leaves; null when it was in no row. */
  readonly from: AllergenRow | null;
}

/** Where each of `codes` sits now, for the line that says what adding will move. */
export function movesOf(draft: Draft, row: AllergenRow, codes: readonly string[]): readonly Move[] {
  const other = listOf(draft, row === 'contains' ? 'may-contain' : 'contains');
  return codes
    .filter((code) => !listOf(draft, row).includes(code))
    .map((code) => ({
      code,
      from: other.includes(code) ? (row === 'contains' ? 'may-contain' : 'contains') : null,
    }));
}

/** Puts `codes` in `row`; a code that sits in the other row leaves it (one allergen, one row). */
export function addTo(
  draft: Draft,
  row: AllergenRow,
  codes: readonly string[],
  offered: readonly string[],
): Draft {
  const add = new Set(codes);
  const mine = new Set([...listOf(draft, row), ...codes]);
  const theirs = new Set(listOf(draft, row === 'contains' ? 'may-contain' : 'contains'));
  for (const code of add) theirs.delete(code);
  const mineList = inOrder(offered, mine);
  const theirList = inOrder(offered, theirs);
  return row === 'contains'
    ? { contains: mineList, mayContain: theirList }
    : { contains: theirList, mayContain: mineList };
}

/** Takes `codes` out of `row`. */
export function removeFrom(draft: Draft, row: AllergenRow, codes: readonly string[]): Draft {
  const drop = new Set(codes);
  const keep = (list: readonly string[]) => list.filter((code) => !drop.has(code));
  return row === 'contains'
    ? { contains: keep(draft.contains), mayContain: draft.mayContain }
    : { contains: draft.contains, mayContain: keep(draft.mayContain) };
}

export type Chip =
  | { readonly kind: 'code'; readonly code: string }
  | { readonly kind: 'group'; readonly group: string; readonly codes: readonly string[] };

/**
 * The chips of one row: a group whose every member is in the row is one chip; otherwise each
 * member keeps its own chip. The group is a display shortcut, never a stored code.
 */
export function chipsOf(
  codes: readonly string[],
  groups: Readonly<Record<string, readonly string[]>>,
): readonly Chip[] {
  const out: Chip[] = [];
  const whole = Object.entries(groups).filter(
    ([, members]) => members.length > 1 && members.every((code) => codes.includes(code)),
  );
  const emitted = new Set<string>();
  for (const code of codes) {
    const hit = whole.find(([, members]) => members.includes(code));
    if (hit === undefined) {
      out.push({ kind: 'code', code });
    } else if (!emitted.has(hit[0])) {
      emitted.add(hit[0]);
      out.push({ kind: 'group', group: hit[0], codes: hit[1] });
    }
  }
  return out;
}

/** How many of a group's members are chosen: a group checkbox is checked, half or empty. */
export function groupState(
  members: readonly string[],
  chosen: ReadonlySet<string>,
): 'all' | 'some' | 'none' {
  const n = members.filter((code) => chosen.has(code)).length;
  return n === 0 ? 'none' : n === members.length ? 'all' : 'some';
}
