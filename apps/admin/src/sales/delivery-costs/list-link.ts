// The part of the /delivery-costs address that opens the list on some rows: the links of the report
// write it, the page reads it, and the list takes out what no longer holds. The paid days are
// `paidFrom` and `paidTo`: `period`, `from` and `to` are the report's, kept for the way back to it.

import {
  FILTER_FIELDS,
  SORTS,
  TABS,
  daysOf,
  filtersOf,
  paidDays,
  type Query,
} from './delivery-costs-types.ts';
import { toId } from '../search-route.ts';

/** What the address asks of the list; a key that is missing was not named. */
export interface ListLink {
  readonly query: Partial<Pick<Query, 'tab' | 'filters' | 'sellerId' | 'sort' | 'direction'>>;
}
export const NO_LINK: ListLink = { query: {} };

const LINK_FIELDS = FILTER_FIELDS.filter((field) => field !== 'paid');
export const LINK_PARAMS = [
  'tab',
  ...LINK_FIELDS,
  'sellerId',
  'paidFrom',
  'paidTo',
  'sort',
  'direction',
] as const;

type Params = Readonly<Record<string, string | string[] | undefined>>;

/** What a link asks of the list. A value the list does not know is left out. */
export function linkOf(params: Params): ListLink {
  const one = (name: string) => {
    const value = params[name];
    return typeof value === 'string' ? value : undefined;
  };
  const tab = TABS.find((value) => value === params.tab);
  const sort = SORTS.find((value) => value === params.sort);
  const sellerId = toId(one('sellerId') ?? '');
  const filters = filtersOf({
    ...Object.fromEntries(LINK_FIELDS.map((field) => [field, one(field)])),
    paid: paidDays({ from: one('paidFrom') ?? '', to: one('paidTo') ?? '' }),
  });
  return {
    query: {
      ...(tab === undefined ? {} : { tab }),
      ...(Object.keys(filters).length === 0 ? {} : { filters }),
      ...(sellerId === null ? {} : { sellerId }),
      ...(sort === undefined
        ? {}
        : { sort, direction: params.direction === 'asc' ? 'asc' : 'desc' }),
    },
  };
}

/** The parameters of a link to these rows. */
export function linkParams({ query }: ListLink): URLSearchParams {
  const { tab, filters = {}, sellerId, sort, direction } = query;
  const days = daysOf(filters.paid);
  const values: Readonly<Record<(typeof LINK_PARAMS)[number], string | null | undefined>> = {
    tab,
    ...(Object.fromEntries(LINK_FIELDS.map((field) => [field, filters[field]])) as Record<
      (typeof LINK_FIELDS)[number],
      string | undefined
    >),
    sellerId,
    paidFrom: days?.from,
    paidTo: days?.to,
    sort,
    direction,
  };
  return new URLSearchParams(
    LINK_PARAMS.flatMap((name) => {
      const value = values[name];
      return value === undefined || value === null || value === '' ? [] : [[name, value]];
    }),
  );
}

/** The names of the link's parameters that `query` no longer holds; all of them for null. */
export function staleLinkParams(params: URLSearchParams, query: Query | null): readonly string[] {
  const now = query === null ? null : linkParams({ query });
  return LINK_PARAMS.filter((name) => {
    const value = params.get(name);
    if (value === null || value === now?.get(name)) return false;
    // `?tab=deliveries` names the list, not one of its tabs, and holds for any of them.
    return !(name === 'tab' && value === 'deliveries');
  });
}
