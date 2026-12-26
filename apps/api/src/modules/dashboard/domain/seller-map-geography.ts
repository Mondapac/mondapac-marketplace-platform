import {
  isInScope,
  levelOf,
  NOWHERE,
  rowKindOf,
  type MapLevels,
  type MapScope,
  type PostcodePlace,
} from './seller-map-places';

/** The point that stands for a postcode or a group: [longitude, latitude]. Never an address. */
export type MapPoint = readonly [number, number];
/** West, south, east, north, in degrees. */
export type MapBox = readonly [number, number, number, number];

export interface GeographySource {
  /** Region codes in the Market's order; empty in a Market without regions. */
  readonly regionCodes: readonly string[];
  regionOf(postcode: string): string | null;
  /** Every service area's code, in the Market's order. */
  readonly areaCodes: readonly string[];
  areaOf(postcode: string): string | null;
  /** False without a council label or a council table. */
  readonly councils: boolean;
  /** The postcodes with a shape. */
  readonly postcodes: ReadonlyMap<
    string,
    { readonly centre: MapPoint; readonly council: string | null }
  >;
}

/** One group the Market's geography knows, whether or not it has a seller. */
export interface MapGroup {
  readonly code: string;
  /** The mean of its postcodes' points; null when none has a shape. */
  readonly centre: MapPoint | null;
}

/**
 * The places of one Market as they are now (ADR-0074 decision 1): built for one request, because an
 * admin can change a service area at any time.
 */
export class MapGeography {
  readonly levels: MapLevels;
  readonly #places = new Map<string, PostcodePlace>();
  readonly #shapes: readonly (PostcodePlace & {
    readonly postcode: string;
    readonly centre: MapPoint;
  })[];

  constructor(private readonly source: GeographySource) {
    this.levels = { regions: source.regionCodes.length > 0, councils: source.councils };
    this.#shapes = [...source.postcodes].map(([postcode, { centre }]) => ({
      ...this.placeOf(postcode),
      postcode,
      centre,
    }));
  }

  placeOf(postcode: string | null): PostcodePlace {
    if (postcode === null) return NOWHERE;
    const known = this.#places.get(postcode);
    if (known !== undefined) return known;
    const shape = this.source.postcodes.get(postcode);
    const place = {
      region: this.source.regionOf(postcode),
      area: this.source.areaOf(postcode),
      council: this.source.councils ? (shape?.council ?? null) : null,
      hasShape: shape !== undefined,
    };
    this.#places.set(postcode, place);
    return place;
  }

  centreOf(postcode: string): MapPoint | null {
    return this.source.postcodes.get(postcode)?.centre ?? null;
  }

  /**
   * Whether the Market has this scope: a known region, a known area, and an area opened within a
   * region where there are regions. An area with no postcode in that region is simply empty there.
   */
  has(scope: MapScope): boolean {
    const { region, area } = scope;
    if (region !== null && !this.source.regionCodes.includes(region)) return false;
    if (area === null) return true;
    if (!this.source.areaCodes.includes(area)) return false;
    return this.levels.regions === (region !== null);
  }

  /** How many postcodes with a shape the scope has. */
  postcodeCount(scope: MapScope): number {
    return this.#shapes.filter((place) => isInScope(place, scope)).length;
  }

  /** The postcodes with a shape of the scope, by their number. */
  postcodesOf(
    scope: MapScope,
  ): readonly { readonly postcode: string; readonly centre: MapPoint }[] {
    return this.#shapes
      .filter((place) => isInScope(place, scope))
      .map(({ postcode, centre }) => ({ postcode, centre }))
      .sort((a, b) => (a.postcode < b.postcode ? -1 : 1));
  }

  /** The box around the points of the scope's postcodes; null when none has a shape. */
  boxOf(scope: MapScope): MapBox | null {
    let box: [number, number, number, number] | null = null;
    for (const place of this.#shapes) {
      if (!isInScope(place, scope)) continue;
      const [lng, lat] = place.centre;
      box =
        box === null
          ? [lng, lat, lng, lat]
          : [
              Math.min(box[0], lng),
              Math.min(box[1], lat),
              Math.max(box[2], lng),
              Math.max(box[3], lat),
            ];
    }
    return box;
  }

  /**
   * The groups that are rows of a scope even without a seller, in the Market's order; a council by its
   * code. An area whose postcodes here all lack a shape is not among them.
   */
  groupsOf(scope: MapScope): readonly MapGroup[] {
    const kind = rowKindOf(scope, this.levels);
    if (kind === null) return [];
    const sums = new Map<string, { lng: number; lat: number; count: number }>();
    for (const place of this.#shapes) {
      const code = place[kind];
      if (code === null || !isInScope(place, scope)) continue;
      const sum = sums.get(code) ?? { lng: 0, lat: 0, count: 0 };
      sum.lng += place.centre[0];
      sum.lat += place.centre[1];
      sum.count += 1;
      sums.set(code, sum);
    }
    const codes =
      kind === 'region'
        ? this.source.regionCodes
        : kind === 'council'
          ? [...sums.keys()].sort()
          : levelOf(scope) === 'country'
            ? this.source.areaCodes
            : this.areaCodesIn(scope.region!);
    return codes.map((code) => {
      const sum = sums.get(code);
      return {
        code,
        centre: sum === undefined ? null : [round(sum.lng / sum.count), round(sum.lat / sum.count)],
      };
    });
  }

  private areaCodesIn(region: string): readonly string[] {
    const here = new Set<string>();
    for (const place of this.#shapes) {
      if (place.region === region && place.area !== null) here.add(place.area);
    }
    return this.source.areaCodes.filter((code) => here.has(code));
  }
}

const round = (degrees: number): number => Math.round(degrees * 10_000) / 10_000;
