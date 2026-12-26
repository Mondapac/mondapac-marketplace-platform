import { parseId } from '@mondapac/shared-kernel';
import { COVERAGE_BANDS, type CoverageBand } from './seller-map-coverage';

// The words of the postcode list of the seller map: its views, sorts, filters and rows.

/** `far`: no seller within the far distance; `sales`: something was sold there in the period. */
export const MAP_POSTCODE_VIEWS = ['all', 'far', 'sales'] as const;
export type MapPostcodeView = (typeof MAP_POSTCODE_VIEWS)[number];
export const MAP_POSTCODE_SORTS = ['postcode', 'council', 'distance', 'gmv'] as const;
export type MapPostcodeSort = (typeof MAP_POSTCODE_SORTS)[number];
export const MAP_POSTCODE_FILTERS = ['activityId', 'band', 'council'] as const;

export interface MapPostcodeFilter {
  readonly view: MapPostcodeView;
  /** The sellers the distance is measured to; null: of any activity. Sales never follow it. */
  readonly activityId: string | null;
  readonly band: CoverageBand | null;
  /** A council's code. */
  readonly council: string | null;
  /** The first characters of a postcode, in capital letters and digits. */
  readonly q: string | null;
}

type Field = { readonly path: string; readonly code: string };

const COUNCIL = /^[A-Za-z0-9_-]{1,64}$/u;

/**
 * The three filters of the list as text, for its request and for a saved filter. A search is not among
 * them: a saved filter would keep a typed postcode, and the name of one can be shared.
 */
export function readPostcodeFilters(
  record: Readonly<Record<string, unknown>>,
  problems: Field[],
): Pick<MapPostcodeFilter, (typeof MAP_POSTCODE_FILTERS)[number]> {
  const read = <T extends string>(path: string, accept: (text: string) => T | null): T | null => {
    const value = record[path];
    if (value === undefined || value === null || value === '') return null;
    const found = typeof value === 'string' ? accept(value) : null;
    if (found === null) problems.push({ path, code: 'format' });
    return found;
  };
  return {
    activityId: read('activityId', (text) => (parseId(text).ok ? text : null)),
    band: read('band', (text) => COVERAGE_BANDS.find((band) => band === text) ?? null),
    council: read('council', (text) => (COUNCIL.test(text) ? text : null)),
  };
}

export interface MapPostcodeListRow {
  readonly postcode: string;
  readonly council: string | null;
  /** Null without the product key. A null `nearest` is nobody at all, so as far as it gets. */
  readonly distance: { readonly nearest: number | null; readonly band: CoverageBand } | null;
  /** Sellers selling in the period, of any activity; null as in the totals. */
  readonly selling: number | null;
  /** Null without the money key, or when the sales could not be read. */
  readonly gmv: bigint | null;
}
