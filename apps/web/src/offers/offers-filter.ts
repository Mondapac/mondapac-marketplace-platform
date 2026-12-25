// The filters of the Offers page as its address says them: `?category=` (a top category's slug),
// `?area=` (the code of the stores' own area) and `?store=` (a store's slug). Pure.

export interface OffersFilter {
  readonly category?: string;
  readonly area?: string;
  readonly store?: string;
}

type Query = Readonly<Record<string, string | string[] | undefined>>;

const RULES = {
  category: /^[a-z0-9-]{1,120}$/u,
  area: /^[A-Za-z0-9_-]{1,64}$/u,
  store: /^(?=.{1,50}$)[a-z0-9]+(-[a-z0-9]+)*$/u,
} as const;
const KEYS = ['category', 'area', 'store'] as const;

/** The filters of a query; a value that cannot be one is left out. */
export function offersFilterOf(query: Query): OffersFilter {
  const filter: { -readonly [K in keyof OffersFilter]: OffersFilter[K] } = {};
  for (const key of KEYS) {
    const raw = query[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value !== undefined && RULES[key].test(value)) filter[key] = value;
  }
  return filter;
}

/** The address of the page under a filter: keys in one order, page 1 left out. */
export function offersHref(filter: OffersFilter, page = 1): string {
  const params = new URLSearchParams();
  for (const key of KEYS) {
    const value = filter[key];
    if (value !== undefined) params.set(key, value);
  }
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query === '' ? '/offers' : `/offers?${query}`;
}

/** The filter with one choice changed; undefined takes it off. */
export function withOffersChoice(
  filter: OffersFilter,
  key: keyof OffersFilter,
  value: string | undefined,
): OffersFilter {
  const next = { ...filter };
  delete next[key];
  return value === undefined ? next : { ...next, [key]: value };
}

export const isFiltered = (filter: OffersFilter): boolean =>
  KEYS.some((key) => filter[key] !== undefined);
