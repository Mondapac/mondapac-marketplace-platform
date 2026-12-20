import type { MarketId } from '@mondapac/shared-kernel';
import {
  loadPostalAreaFile,
  postalAreasCovered,
  type PostalAreaFile,
  type PostalAreaGeometry,
} from './postal-area-file';
import type { AreaBoundary, BoundarySource } from './service-area-boundaries';

type Position = readonly [number, number];
type Ring = readonly Position[];
type Polygon = readonly Ring[];

/** About 100 m: the outline is a guide on a map, not a delivery rule (the postcode decides). */
const TOLERANCE_DEGREES = 0.001;
/** Islands and slivers under about 1 km² are left out. */
const MIN_AREA_SQUARE_DEGREES = 0.0001;
/** About 11 m. */
const DECIMALS = 4;
/** The storefront map's cap (service-area-boundaries.ts): a browser draws every point. */
export const MAX_OUTLINE_POINTS = 20_000;
/**
 * The most postal areas one outline is built from. Dissolving costs about the square of the shared
 * edges, so a list that covers more (a whole state) is answered as too large from a cheap count of
 * its raw points, without dissolving (Hassan's review of #1958). Greater Brisbane covers 128.
 */
export const MAX_OUTLINE_POSTAL_AREAS = 500;
/** How long a parsed postal-area file is kept after its last use (about 55 MB for AU). */
export const POSTAL_AREA_FILE_KEPT_MS = 60_000;
/** How many built outlines are kept, so the same list checked again is answered from memory. */
const KEPT_OUTLINES = 16;

/** The outline of an area as the server builds it on save (ADR-0060 decision 6). */
export interface BuiltAreaOutline {
  /** Empty coordinates when none of the area's postcodes has a postal area in the file. */
  readonly boundary: AreaBoundary;
  readonly source: BoundarySource;
  /** How many postal areas of the file the entries cover. */
  readonly postalAreas: number;
  /** How many points the outline has; over {@link MAX_OUTLINE_POINTS} it is never stored. */
  readonly points: number;
}

const key = ([x, y]: Position): string => `${x},${y}`;

/** Twice the signed area of a closed ring (positive = counter-clockwise). */
function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  }
  return sum;
}

/** Whether a point lies inside a closed ring (ray casting). */
function pointInRing([x, y]: Position, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const ccw = (ring: Ring): Ring => (ringArea(ring) < 0 ? [...ring].reverse() : ring);
const cw = (ring: Ring): Ring => (ringArea(ring) > 0 ? [...ring].reverse() : ring);

interface Edge {
  readonly a: Position;
  readonly b: Position;
  readonly undirected: string;
}

/**
 * The outline of the union of polygons that tile without overlap (postal areas), the same
 * algorithm as scripts/service-areas/boundary-geometry.mjs: every edge two polygons share is
 * dropped (the bundled file is rounded, so a shared border has the same vertices in both), the
 * rest is chained into closed rings, and each ring becomes an outer ring or a hole of the
 * smallest ring that holds it.
 */
export function dissolvePolygons(polygons: readonly Polygon[]): Polygon[] {
  const count = new Map<string, number>();
  const edges: Edge[] = [];
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[i + 1]!;
        if (key(a) === key(b)) continue;
        const undirected = [key(a), key(b)].sort().join('|');
        count.set(undirected, (count.get(undirected) ?? 0) + 1);
        edges.push({ a, b, undirected });
      }
    }
  }
  const outline = edges.filter((edge) => count.get(edge.undirected) === 1);
  const from = new Map<string, Edge[]>();
  for (const edge of outline) {
    const list = from.get(key(edge.a)) ?? [];
    list.push(edge);
    from.set(key(edge.a), list);
  }
  const used = new Set<Edge>();
  const rings: Position[][] = [];
  for (const start of outline) {
    if (used.has(start)) continue;
    const ring: Position[] = [start.a];
    let edge: Edge | undefined = start;
    while (edge !== undefined && !used.has(edge)) {
      used.add(edge);
      ring.push(edge.b);
      if (key(edge.b) === key(start.a)) break;
      edge = (from.get(key(edge.b)) ?? []).find((next) => !used.has(next));
    }
    if (ring.length >= 4 && key(ring[0]!) === key(ring[ring.length - 1]!)) rings.push(ring);
  }
  const depth = rings.map(
    (ring, i) => rings.filter((other, j) => j !== i && pointInRing(ring[0]!, other)).length,
  );
  const outers: Ring[][] = rings
    .map((ring, i) => ({ ring, i }))
    .filter(({ i }) => depth[i]! % 2 === 0)
    .map(({ ring }) => [ccw(ring)]);
  rings.forEach((ring, i) => {
    if (depth[i]! % 2 === 0) return;
    const holders = outers
      .filter((polygon) => pointInRing(ring[0]!, polygon[0]!))
      .sort((p, q) => Math.abs(ringArea(p[0]!)) - Math.abs(ringArea(q[0]!)));
    holders[0]?.push(cw(ring));
  });
  return outers;
}

function perpendicular(p: Position, a: Position, b: Position): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / length;
}

/** Douglas-Peucker on an open line, keeping both ends. */
function simplifyLine(points: Ring, tolerance: number): Ring {
  if (points.length < 3) return points;
  let worst = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicular(points[i]!, points[0]!, points[points.length - 1]!);
    if (d > worst) {
      worst = d;
      at = i;
    }
  }
  if (worst <= tolerance) return [points[0]!, points[points.length - 1]!];
  const left = simplifyLine(points.slice(0, at + 1), tolerance);
  const right = simplifyLine(points.slice(at), tolerance);
  return [...left.slice(0, -1), ...right];
}

/** A closed ring simplified, split at its farthest point so both halves keep their shape. */
function simplifyRing(ring: Ring, tolerance: number): Ring {
  let far = 0;
  let distance = 0;
  for (let i = 1; i < ring.length - 1; i++) {
    const d = Math.hypot(ring[i]![0] - ring[0]![0], ring[i]![1] - ring[0]![1]);
    if (d > distance) {
      distance = d;
      far = i;
    }
  }
  if (far === 0) return ring;
  const first = simplifyLine(ring.slice(0, far + 1), tolerance);
  const second = simplifyLine(ring.slice(far), tolerance);
  return [...first.slice(0, -1), ...second];
}

/** Rings within `tolerance` of the original, slivers dropped (a dropped shell takes its holes). */
export function simplifyPolygons(polygons: readonly Polygon[]): Polygon[] {
  const round = (n: number): number => Number(n.toFixed(DECIMALS));
  const clean = (ring: Ring): Ring | undefined => {
    const out = simplifyRing(ring, TOLERANCE_DEGREES).map(([x, y]): Position => [
      round(x),
      round(y),
    ]);
    return out.length >= 4 && Math.abs(ringArea(out)) / 2 >= MIN_AREA_SQUARE_DEGREES
      ? out
      : undefined;
  };
  const result: Polygon[] = [];
  for (const [outer, ...holes] of polygons) {
    if (outer === undefined) continue;
    const shell = clean(outer);
    if (shell === undefined) continue;
    result.push([shell, ...holes.map(clean).filter((ring): ring is Ring => ring !== undefined)]);
  }
  return result;
}

const polygonsOf = (geometry: PostalAreaGeometry): readonly Polygon[] =>
  geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

/** The outline of `entries` from a loaded postal-area file. */
export function buildAreaOutline(
  file: PostalAreaFile,
  entries: readonly string[],
): BuiltAreaOutline {
  const covered = postalAreasCovered(file, entries);
  const polygons = covered.flatMap((code) => polygonsOf(file.byPostcode.get(code)!));
  const { name, licence, attribution } = file.source;
  if (covered.length > MAX_OUTLINE_POSTAL_AREAS) {
    let raw = 0;
    for (const polygon of polygons) for (const ring of polygon) raw += ring.length;
    return {
      boundary: { type: 'MultiPolygon', coordinates: [] },
      source: { name, licence, attribution },
      postalAreas: covered.length,
      points: Math.max(raw, MAX_OUTLINE_POINTS + 1),
    };
  }
  const coordinates = simplifyPolygons(dissolvePolygons(polygons));
  let points = 0;
  for (const polygon of coordinates) for (const ring of polygon) points += ring.length;
  return {
    boundary: { type: 'MultiPolygon', coordinates },
    source: { name, licence, attribution },
    postalAreas: covered.length,
    points,
  };
}

/**
 * Builds a ServiceArea's outline from the Market's bundled postal-area file (ADR-0060 decision 6):
 * config/postal-areas/<MARKET>/postal-areas.geojson, read when an area is checked or saved and
 * dropped a minute after its last use (the AU file takes about 55 MB of heap once parsed; a form's
 * Check and Save come seconds apart), never at boot or on a map read. The last 16 outlines are kept
 * too, so the same list checked again costs nothing. Nothing calls an outside service. A Market without a file answers null: its areas have no
 * outline. An unreadable or invalid file throws.
 */
export class PostalAreaOutlines {
  /** The parsed file of a Market, dropped {@link POSTAL_AREA_FILE_KEPT_MS} after its last use. */
  readonly #files = new Map<
    MarketId,
    { readonly file: PostalAreaFile | null; timer: ReturnType<typeof setTimeout> }
  >();
  /** The latest outlines built, by Market and entry list, oldest first. */
  readonly #outlines = new Map<string, BuiltAreaOutline>();

  constructor(
    private readonly directories: readonly string[],
    private readonly keptMs: number = POSTAL_AREA_FILE_KEPT_MS,
  ) {}

  build(market: MarketId, entries: readonly string[]): BuiltAreaOutline | null {
    const cacheKey = `${market}\n${entries.join('\n')}`;
    const kept = this.#outlines.get(cacheKey);
    if (kept !== undefined) return kept;
    const file = this.#fileOf(market);
    if (file === null) return null;
    const built = Object.freeze(buildAreaOutline(file, entries));
    this.#outlines.set(cacheKey, built);
    if (this.#outlines.size > KEPT_OUTLINES) {
      this.#outlines.delete(this.#outlines.keys().next().value!);
    }
    return built;
  }

  /** The Market's file, read once and kept a short while; a read error is never kept. */
  #fileOf(market: MarketId): PostalAreaFile | null {
    const held = this.#files.get(market);
    if (held !== undefined) {
      held.timer.refresh();
      return held.file;
    }
    let file: PostalAreaFile | null = null;
    for (const directory of this.directories) {
      const found = loadPostalAreaFile(directory, market);
      if (found !== undefined) {
        file = found;
        break;
      }
    }
    const timer = setTimeout(() => this.#files.delete(market), this.keptMs);
    timer.unref();
    this.#files.set(market, { file, timer });
    return file;
  }
}
