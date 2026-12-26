import type { MapPoint } from './seller-map-geography';

// How far each postcode is from the nearest seller (seller map PR 6, ADR-0074). A straight line over the
// ground between the points of two postcodes: good for planning, never a promise of a delivery. Pure.

export type DistanceUnit = 'km' | 'mi';

/** The Market's two distances: up to `near`, up to `far`, and beyond. */
export interface CoverageSettings {
  readonly unit: DistanceUnit;
  readonly near: number;
  readonly far: number;
}

export const COVERAGE_BANDS = ['near', 'between', 'far'] as const;
export type CoverageBand = (typeof COVERAGE_BANDS)[number];

/** Mean radius of the Earth. */
const EARTH: Record<DistanceUnit, number> = { km: 6371.0088, mi: 3958.7613 };

type Vector = readonly [number, number, number];

function vectorOf([lng, lat]: MapPoint): Vector {
  const [east, north] = [(lng * Math.PI) / 180, (lat * Math.PI) / 180];
  return [Math.cos(north) * Math.cos(east), Math.cos(north) * Math.sin(east), Math.sin(north)];
}

const squared = (a: Vector, b: Vector): number =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** From the square of the straight line through the Earth to the way over it, to one decimal. */
const overGround = (chord: number, unit: DistanceUnit): number =>
  Math.round(2 * EARTH[unit] * Math.asin(Math.min(1, Math.sqrt(chord) / 2)) * 10) / 10;

/** The distance from any point to the nearest of `points`; null when there is none. */
export function nearestTo(
  points: readonly MapPoint[],
  unit: DistanceUnit,
): (from: MapPoint) => number | null {
  const vectors = points.map(vectorOf);
  return (from) => {
    if (vectors.length === 0) return null;
    const here = vectorOf(from);
    let least = Infinity;
    for (const vector of vectors) least = Math.min(least, squared(here, vector));
    return overGround(least, unit);
  };
}

/** The band of the distance as it is shown. Nobody anywhere is as far as it gets. */
export const bandOf = (distance: number | null, { near, far }: CoverageSettings): CoverageBand =>
  distance === null || distance > far ? 'far' : distance > near ? 'between' : 'near';
