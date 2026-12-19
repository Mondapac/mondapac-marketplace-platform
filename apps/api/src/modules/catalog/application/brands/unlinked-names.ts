import { ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { brandNameKey } from '../../domain/brand';
import { invalid, type ValidationFailure } from './brand-views';

/**
 * The Unlinked names list (brands v2 phase 3, design section 5.1): the brand texts of published
 * products that named no brand, grouped by their near-duplicate key (`brandNameKey`). Pure: the
 * store hands the rows of `products.brand_text`, this file folds, filters and sorts them.
 */

/** The default and largest page of the list. */
export const UNLINKED_PAGE_DEFAULT = 25;
export const UNLINKED_PAGE_MAX = 100;
/** The highest page number: 100 pages of 100 stay within the paged rows cap. */
export const UNLINKED_MAX_PAGE = 100;
/**
 * The most (name key, spelling, seller) rows one read folds. Past it the list says so (`capped`)
 * and shows the groups it read; the register item FE-20261219-brands-unlinked-names-scale names the
 * step that lifts it.
 */
export const UNLINKED_ROWS_MAX = 20_000;
/** The spellings a row carries, most used first. */
export const UNLINKED_SPELLINGS_SHOWN = 5;
/** The most names one Ignore or Stop ignoring changes, rows picked by hand or by the filter. */
export const UNLINKED_BATCH_MAX = 200;

export const UNLINKED_SORTS = ['products', 'sellers', 'name', 'spellings'] as const;
export type UnlinkedSort = (typeof UNLINKED_SORTS)[number];

export const UNLINKED_VIEWS = ['open', 'ignored'] as const;
export type UnlinkedView = (typeof UNLINKED_VIEWS)[number];

/** One row the store reads: a spelling of a name key, the owning seller, how many products. */
export interface UnlinkedTextRow {
  readonly nameKey: string;
  readonly text: string;
  /** The seller who owns the products; null for platform products. */
  readonly sellerId: string | null;
  readonly productCount: number;
}

/** A name key an admin set aside. */
export interface IgnoredNameRecord {
  readonly nameKey: string;
  readonly name: string;
  readonly ignoredAt: string;
}

export interface UnlinkedSpelling {
  readonly text: string;
  readonly productCount: number;
}

/** One group of the list: the spellings of one name key that named no brand. */
export interface UnlinkedNameGroup {
  readonly nameKey: string;
  /** The most used spelling (ties: A to Z); what the list shows as the name. */
  readonly name: string;
  /** At most {@link UNLINKED_SPELLINGS_SHOWN}, most used first. */
  readonly spellings: readonly UnlinkedSpelling[];
  readonly spellingCount: number;
  /** Published products of the Market with one of the spellings and no brand. */
  readonly productCount: number;
  /** Distinct sellers who own those products. */
  readonly sellerCount: number;
  /** When an admin set the name aside; null in the Open view. */
  readonly ignoredAt: string | null;
}

/** The filter of the list (and of its export and its "all matching" batch). */
export interface UnlinkedFilter {
  readonly view: UnlinkedView;
  /** Matches a spelling (any case) or the name key of the text. */
  readonly q: string | null;
  /** Only names that two or more sellers typed. */
  readonly onlyFromSeveralSellers: boolean;
}

export const UNLINKED_FILTER_KEYS = ['view', 'onlyFromSeveralSellers'] as const;

const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

/** Reads `view` (open by default) and the switch `onlyFromSeveralSellers` of a closed record. */
export function unlinkedFilterOf(
  record: Readonly<Record<string, unknown>>,
  q: string | null,
): Result<UnlinkedFilter, ValidationFailure> {
  let view: UnlinkedView = 'open';
  const rawView = record['view'];
  if (!absent(rawView)) {
    const found = UNLINKED_VIEWS.find((candidate) => candidate === rawView);
    if (found === undefined) return invalid('view', 'value');
    view = found;
  }
  const raw = record['onlyFromSeveralSellers'];
  let several = false;
  if (!absent(raw) && raw !== false) {
    if (raw === true || raw === 'true' || raw === '1') several = true;
    else if (raw !== 'false' && raw !== '0') return invalid('onlyFromSeveralSellers', 'type');
  }
  return ok({ view, q, onlyFromSeveralSellers: several });
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Folds the store's rows into one group per name key, in no particular order. */
export function foldUnlinkedRows(
  rows: readonly UnlinkedTextRow[],
  ignored: ReadonlyMap<string, IgnoredNameRecord>,
): UnlinkedNameGroup[] {
  const byKey = new Map<
    string,
    { spellings: Map<string, number>; sellers: Set<string>; products: number }
  >();
  for (const row of rows) {
    let group = byKey.get(row.nameKey);
    if (group === undefined) {
      group = { spellings: new Map(), sellers: new Set(), products: 0 };
      byKey.set(row.nameKey, group);
    }
    group.spellings.set(row.text, (group.spellings.get(row.text) ?? 0) + row.productCount);
    if (row.sellerId !== null) group.sellers.add(row.sellerId);
    group.products += row.productCount;
  }
  return [...byKey].map(([nameKey, group]) => {
    const spellings = [...group.spellings]
      .map(([text, productCount]) => ({ text, productCount }))
      .sort((a, b) => b.productCount - a.productCount || byText(a.text, b.text));
    return {
      nameKey,
      name: spellings[0]!.text,
      spellings: spellings.slice(0, UNLINKED_SPELLINGS_SHOWN),
      spellingCount: spellings.length,
      productCount: group.products,
      sellerCount: group.sellers.size,
      ignoredAt: ignored.get(nameKey)?.ignoredAt ?? null,
    };
  });
}

/** The groups the filter keeps: the view (open or set aside), the search text and the switch. */
export function filterUnlinked(
  groups: readonly UnlinkedNameGroup[],
  ignored: ReadonlyMap<string, IgnoredNameRecord>,
  filter: UnlinkedFilter,
): UnlinkedNameGroup[] {
  const text = filter.q?.toLowerCase() ?? null;
  const key = filter.q === null ? '' : brandNameKey(filter.q);
  return groups.filter((group) => {
    if (ignored.has(group.nameKey) !== (filter.view === 'ignored')) return false;
    if (filter.onlyFromSeveralSellers && group.sellerCount < 2) return false;
    if (text === null) return true;
    if (key !== '' && group.nameKey.includes(key)) return true;
    return group.spellings.some((spelling) => spelling.text.toLowerCase().includes(text));
  });
}

/** Sorts the groups; ties end on the name key, so pages never overlap. */
export function sortUnlinked(
  groups: readonly UnlinkedNameGroup[],
  sort: UnlinkedSort,
  direction: 'asc' | 'desc',
): UnlinkedNameGroup[] {
  const sign = direction === 'asc' ? 1 : -1;
  const value = (group: UnlinkedNameGroup): number | string => {
    switch (sort) {
      case 'products':
        return group.productCount;
      case 'sellers':
        return group.sellerCount;
      case 'spellings':
        return group.spellingCount;
      case 'name':
        return group.name.toLowerCase();
    }
  };
  return [...groups].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    const order =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : byText(String(left), String(right));
    return order !== 0 ? sign * order : byText(a.nameKey, b.nameKey);
  });
}

/** A name key as a request names it: 1 to 480 lower-case letters and digits, as brandNameKey writes it. */
export function nameKeyOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw === '' || raw.length > 480) return null;
  return brandNameKey(raw) === raw ? raw : null;
}
