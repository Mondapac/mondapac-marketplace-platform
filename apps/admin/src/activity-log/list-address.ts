import type { PagedQuery } from '@mondapac/ui';

// What the URL of a page of the Audit Logs holds: the view, the filters and the opened row, so a
// link shows another admin the same rows. The search text is left out, because it may be anything a
// person pasted. Pure, so it is tested without a page.

export const START_WHEN = 'last-30-days';
/** In the URL only: no time filter. Without `when` the page opens with the last 30 days. */
const ALL_TIME = 'all';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (text: string): boolean => UUID.test(text);

export type ListFilters = Readonly<Record<string, string>>;
export type AddressQuery = Pick<PagedQuery, 'tab' | 'filters'>;
export interface ListAddress extends AddressQuery {
  /** The opened row. */
  readonly entry: string | null;
}

export interface AddressFormat {
  /** Reads the address; what is not valid is left out. */
  readonly read: (params: URLSearchParams) => ListAddress;
  /** The query string of what the list shows and the opened row ('' for the page as it opens). */
  readonly write: (address: ListAddress) => string;
}

export function addressFormat({
  views,
  entry: entryName,
  filters: known,
  isPinned = () => false,
}: {
  /** The first is the one the page opens with. */
  readonly views: readonly string[];
  /** The name of the opened row in the URL. */
  readonly entry: string;
  /** The filters in the order of the panel (`when` is one of them), and what each may hold. */
  readonly filters: readonly (readonly [string, (value: string) => boolean])[];
  /** Filters that look for one thing over all time, unless the link says otherwise. */
  readonly isPinned?: (filters: ListFilters) => boolean;
}): AddressFormat {
  const first = views[0] ?? 'all';
  return {
    read(params) {
      const given: Record<string, string> = {};
      for (const [name, accepts] of known) {
        const value = params.get(name)?.trim() ?? '';
        if (value !== '' && accepts(value)) given[name] = value;
      }
      const filters =
        given['when'] !== undefined || params.get('when') === ALL_TIME || isPinned(given)
          ? given
          : { when: START_WHEN, ...given };
      const view = params.get('view');
      const entry = params.get(entryName)?.trim().toLowerCase() ?? '';
      return {
        tab: views.find((one) => one === view) ?? first,
        filters,
        entry: isUuid(entry) ? entry : null,
      };
    },
    write({ tab, filters, entry }) {
      const params = new URLSearchParams();
      if (tab !== first) params.set('view', tab);
      for (const [name] of known) {
        const value = filters[name];
        if (value === undefined) {
          if (name === 'when' && !isPinned(filters)) params.set(name, ALL_TIME);
        } else if (name !== 'when' || value !== START_WHEN || isPinned(filters)) {
          params.set(name, value);
        }
      }
      if (entry !== null) params.set(entryName, entry);
      const text = params.toString();
      return text === '' ? '' : `?${text}`;
    },
  };
}
