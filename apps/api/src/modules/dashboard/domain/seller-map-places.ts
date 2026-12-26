// Where a seller counts on the seller map (ADR-0074 decision 1). Pure: the postcode, the Market's
// tables and nothing else decide. A seller counts at the deepest level its postcode gives, so every
// total is the sum of the rows below it plus the remainder "not on the map".

/** Where a postcode lies. A postcode nobody knows is all null and has no shape. */
export interface PostcodePlace {
  /** By the Market's postcode ranges; null in none of them, or in a Market without regions. */
  readonly region: string | null;
  readonly area: string | null;
  /** Null when unknown, also while the Market's council boundaries are not in yet. */
  readonly council: string | null;
  /** False for a PO box and the like: it has no circle, and still its region and area. */
  readonly hasShape: boolean;
}

export const NOWHERE: PostcodePlace = Object.freeze({
  region: null,
  area: null,
  council: null,
  hasShape: false,
});

export interface PlacedSeller extends PostcodePlace {
  readonly sellerId: string;
  /** Decided by `sellers`; the application layer hands it over, as it does `selling`. */
  readonly standing: 'approved' | 'waiting' | 'suspended';
  /** Has the status "selling" in the period; false while that is not known. */
  readonly selling: boolean;
  readonly postcode: string | null;
  /** Passes the business-activity filter. Counts only: money never looks at it (decision 7.1). */
  readonly counted: boolean;
}

/** What the Market has: a level it does not have is left out. */
export interface MapLevels {
  readonly regions: boolean;
  readonly councils: boolean;
}

/** The group an answer is about. The country: both null. */
export interface MapScope {
  readonly region: string | null;
  readonly area: string | null;
}

export const COUNTRY: MapScope = Object.freeze({ region: null, area: null });

export type MapLevel = 'country' | 'region' | 'area';

export const levelOf = ({ region, area }: MapScope): MapLevel =>
  area !== null ? 'area' : region !== null ? 'region' : 'country';

/** What the rows of a scope are; null: nothing between an area and its postcodes. */
export type MapRowKind = 'region' | 'area' | 'council';

export function rowKindOf(scope: MapScope, levels: MapLevels): MapRowKind | null {
  switch (levelOf(scope)) {
    case 'country':
      return levels.regions ? 'region' : 'area';
    case 'region':
      return 'area';
    case 'area':
      return levels.councils ? 'council' : null;
  }
}

/** Sellers with a shape and no area (or council): a row of its own, "Outside service areas". */
export const OUTSIDE = 'outside';
/** Sellers of the scope that no row below holds: the remainder "not on the map". */
export const NOT_ON_MAP = 'not-on-map';

/**
 * The group of a scope a place falls in, as a fixed code: `in:<code>`, {@link OUTSIDE} or
 * {@link NOT_ON_MAP}. While an area has no councils to show, its sellers with a shape are in
 * {@link OUTSIDE}, which the answer then does not list as a row.
 */
export function groupOf(place: PostcodePlace, kind: MapRowKind | null): string {
  const code = kind === null ? null : place[kind];
  // A council comes from the shape's own entry, so a council row never holds one without a shape.
  if (code !== null) return groupKey(code);
  // "Outside every region" does not exist: a postcode in no range is not on the map.
  return place.hasShape && kind !== 'region' ? OUTSIDE : NOT_ON_MAP;
}

export const groupKey = (code: string): string => `in:${code}`;

/**
 * The sellers a list keeps that no code names: `outside-areas` have a circle outside every service
 * area, `not-on-map` have none (no postcode, or one without a shape): the notice under the map.
 */
export const MAP_SELECTIONS = ['outside-areas', 'not-on-map'] as const;
export type MapSelection = (typeof MAP_SELECTIONS)[number];

/** Whether a place is kept: the same answers as the totals count (`countScope`). */
export function isSelected(place: PostcodePlace, selection: MapSelection | null): boolean {
  if (selection === null) return true;
  return selection === 'not-on-map' ? !place.hasShape : place.hasShape && place.area === null;
}

export function isInScope(place: PostcodePlace, { region, area }: MapScope): boolean {
  return (region === null || place.region === region) && (area === null || place.area === area);
}
