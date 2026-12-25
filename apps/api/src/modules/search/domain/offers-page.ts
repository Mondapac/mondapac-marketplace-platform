import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { OfferHit } from './offer-document';
import type { NamedCategory } from './scope-counts';
import type { SearchValidationFailed } from './search-query';
import { parseShelfQuery, type ShelfRequest } from './shelf-query';

// The buyer site's Offers page (marketing plan PR 2.6), the part without any read: what may be
// asked, the order of the list, its filters and their counts. Pure.

/** What the buyer app asked, as the transport hands it over. */
export interface OffersPageRequest extends ShelfRequest {
  /** The code of a store's own area. */
  readonly area?: string | undefined;
  /** A store address (slug). */
  readonly store?: string | undefined;
}

export interface OffersPageQuery {
  readonly categoryId: Id<'Category'> | null;
  readonly area: string | null;
  readonly store: string | null;
  readonly limit: number;
  readonly page: number;
}

const AREA = /^[A-Za-z0-9_-]{1,64}$/u;
const SLUG = /^(?=.{1,50}$)[a-z0-9]+(-[a-z0-9]+)*$/u;

/** Checks a request (pure): the shelf's own rules, and a well-formed area code and store slug. */
export function parseOffersPageQuery(
  request: OffersPageRequest,
): Result<OffersPageQuery, SearchValidationFailed> {
  const shelf = parseShelfQuery(request);
  if (!shelf.ok) return shelf;
  const { categoryId, limit, page } = shelf.value;
  for (const [path, value, rule] of [
    ['area', request.area, AREA],
    ['store', request.store, SLUG],
  ] as const) {
    if (value !== undefined && value !== '' && (typeof value !== 'string' || !rule.test(value))) {
      return err({ code: 'validation.failed', fields: [{ path, code: 'format' }] });
    }
  }
  return ok({
    categoryId,
    area: request.area || null,
    store: request.store || null,
    limit,
    page: page ?? 1,
  });
}

/** The store of an entry, as the page filters by it. */
export interface OfferStore {
  readonly sellerId: Id<'Seller'>;
  readonly slug: string;
  readonly name: string;
  readonly areaCode: string;
  readonly areaName: string | null;
}

/** One product of the list. */
export interface OfferEntry {
  readonly hit: OfferHit;
  readonly store: OfferStore;
}

/**
 * The entries with the sellers taking turns: the first of each seller, then the second of each, and
 * so on, in the order given. One store with hundreds of offers never fills the first pages alone.
 */
export function inTurns<T>(entries: readonly T[], sellerOf: (entry: T) => string): readonly T[] {
  const taken = new Map<string, number>();
  return entries
    .map((entry, index) => {
      const seller = sellerOf(entry);
      const turn = taken.get(seller) ?? 0;
      taken.set(seller, turn + 1);
      return { entry, index, turn };
    })
    .sort((a, b) => a.turn - b.turn || a.index - b.index)
    .map(({ entry }) => entry);
}

/** The top category above each category (itself when it has none above). */
export function topCategoriesOf(
  tree: readonly NamedCategory[],
): ReadonlyMap<Id<'Category'>, Id<'Category'>> {
  const parentOf = new Map(tree.map((node) => [node.id, node.parentId]));
  const tops = new Map<Id<'Category'>, Id<'Category'>>();
  for (const { id } of tree) {
    let top = id;
    const seen = new Set([top]);
    for (;;) {
      const parent = parentOf.get(top);
      if (parent === undefined || parent === null || !parentOf.has(parent)) break;
      // The live tree has no loops; the set keeps a bad answer from looping here.
      if (seen.has(parent)) break;
      seen.add(parent);
      top = parent;
    }
    tops.set(id, top);
  }
  return tops;
}

/** These categories with every category below them; one the tree does not hold is left out. */
export function withCategoriesBelow(
  tree: readonly NamedCategory[],
  ids: readonly Id<'Category'>[],
): readonly Id<'Category'>[] {
  const below = new Map<Id<'Category'>, Id<'Category'>[]>();
  for (const { id, parentId } of tree) {
    if (parentId !== null) below.set(parentId, [...(below.get(parentId) ?? []), id]);
  }
  const live = new Set(tree.map(({ id }) => id));
  const found = new Set<Id<'Category'>>();
  const next = ids.filter((id) => live.has(id));
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (found.has(id)) continue;
    found.add(id);
    next.push(...(below.get(id) ?? []));
  }
  return [...found];
}

export interface OffersFilter {
  /** A category with every category below it; null for any. */
  readonly categoryIds: readonly Id<'Category'>[] | null;
  readonly area: string | null;
  readonly store: string | null;
}

export interface OfferFacets {
  /** Top categories, most products first. */
  readonly categories: readonly { readonly id: Id<'Category'>; readonly count: number }[];
  /** Areas of the stores, most products first. */
  readonly areas: readonly {
    readonly code: string;
    readonly name: string | null;
    readonly count: number;
  }[];
}

const matches = (filter: OffersFilter) => {
  const wanted = filter.categoryIds === null ? null : new Set(filter.categoryIds);
  return ({ hit, store }: OfferEntry): boolean =>
    (wanted === null || hit.categoryIds.some((id) => wanted.has(id))) &&
    (filter.area === null || store.areaCode === filter.area) &&
    (filter.store === null || store.slug === filter.store);
};

export const entriesOf = (
  entries: readonly OfferEntry[],
  filter: OffersFilter,
): readonly OfferEntry[] => entries.filter(matches(filter));

/**
 * How many products each choice of a filter would show with the other filters as they are, so the
 * number on a choice is the number of the page it opens.
 */
export function facetsOf(
  entries: readonly OfferEntry[],
  filter: OffersFilter,
  tops: ReadonlyMap<Id<'Category'>, Id<'Category'>>,
): OfferFacets {
  const byCategory = new Map<Id<'Category'>, number>();
  for (const { hit } of entriesOf(entries, { ...filter, categoryIds: null })) {
    const own = new Set(
      hit.categoryIds.flatMap((id) => {
        const top = tops.get(id);
        return top === undefined ? [] : [top];
      }),
    );
    for (const id of own) byCategory.set(id, (byCategory.get(id) ?? 0) + 1);
  }
  const byArea = new Map<string, { code: string; name: string | null; count: number }>();
  for (const { store } of entriesOf(entries, { ...filter, area: null })) {
    const area = byArea.get(store.areaCode) ?? {
      code: store.areaCode,
      name: store.areaName,
      count: 0,
    };
    byArea.set(store.areaCode, { ...area, count: area.count + 1 });
  }
  const most =
    <T extends { readonly count: number }>(key: (one: T) => string) =>
    (a: T, b: T) =>
      b.count - a.count || (key(a) < key(b) ? -1 : 1);
  return {
    categories: [...byCategory].map(([id, count]) => ({ id, count })).sort(most((one) => one.id)),
    areas: [...byArea.values()].sort(most((one) => one.name ?? one.code)),
  };
}
