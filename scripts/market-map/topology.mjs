// Pure geometry for build-market-map.mjs: no I/O, no dependencies. Coordinates are [lng, lat] pairs
// already rounded, so a border two shapes share has the same vertices in both.

import { pointInRing, ringArea, simplifyLine } from '../service-areas/boundary-geometry.mjs';

const key = ([x, y]) => `${x},${y}`;

/** The polygons of a GeoJSON Polygon or MultiPolygon, each a list of closed rings. */
export const polygonsOf = (geometry) =>
  geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

/**
 * Simplifies shapes that tile (postal areas, regions) so that neighbours still share their border.
 * Every ring is cut into lines at the points where three or more borders meet; a line is simplified
 * once, in one direction, whichever shape it is read from. `toleranceOf(id)` is in degrees; a line
 * takes the smaller tolerance of the shapes beside it. A part of a shape that collapses is dropped,
 * but never a whole shape: that one keeps its lines as they are. A ring under `minArea` square
 * degrees is dropped too, except the largest of its shape.
 *
 * @param {Map<string, number[][][][]>} shapes polygons by id
 */
export function simplifyShared(shapes, toleranceOf, minArea = 0) {
  const vertices = new Map(); // vertex key -> neighbouring vertex keys
  const owners = new Map(); // undirected edge key -> ids
  const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const [id, polygons] of shapes) {
    for (const ring of polygons.flat()) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = key(ring[i]);
        const b = key(ring[i + 1]);
        if (a === b) continue;
        for (const [from, to] of [
          [a, b],
          [b, a],
        ]) {
          if (!vertices.has(from)) vertices.set(from, new Set());
          vertices.get(from).add(to);
        }
        const edge = edgeKey(a, b);
        if (!owners.has(edge)) owners.set(edge, new Set());
        owners.get(edge).add(id);
      }
    }
  }
  const isNode = (vertex) => vertices.get(vertex).size !== 2;

  const kept = new Set(); // ids whose lines stay as they are
  const run = () => {
    const lines = new Map(); // canonical line key -> simplified points
    const simplifiedLine = (points) => {
      const ends = [key(points[0]), key(points[points.length - 1])];
      const inner = [key(points[1]), key(points[points.length - 2])];
      const reversed = ends[0] === ends[1] ? inner[0] > inner[1] : ends[0] > ends[1];
      const line = reversed ? [...points].reverse() : points;
      const id = `${key(line[0])}>${key(line[1])}>${key(line[line.length - 1])}`;
      if (!lines.has(id)) {
        const beside = [...owners.get(edgeKey(key(line[0]), key(line[1])))];
        const tolerance = beside.some((owner) => kept.has(owner))
          ? 0
          : Math.min(...beside.map(toleranceOf));
        lines.set(id, tolerance === 0 ? line : simplifyOne(line, tolerance));
      }
      const result = lines.get(id);
      return reversed ? [...result].reverse() : result;
    };
    const simplifiedRing = (ring) => {
      const points = ring.slice(0, -1).filter((p, i, all) => key(p) !== key(all.at(i - 1)));
      let start = points.findIndex((p) => isNode(key(p)));
      if (start === -1) {
        // A ring nothing else touches at a point (an island): start at its smallest vertex, so an
        // enclave and the hole around it are cut alike.
        start = points.reduce((best, p, i) => (key(p) < key(points[best]) ? i : best), 0);
      }
      const turned = [...points.slice(start), ...points.slice(0, start), points[start]];
      const out = [];
      let from = 0;
      for (let i = 1; i < turned.length; i++) {
        if (i === turned.length - 1 || isNode(key(turned[i]))) {
          out.push(...simplifiedLine(turned.slice(from, i + 1)).slice(0, -1));
          from = i;
        }
      }
      out.push(out[0]);
      return out;
    };
    const result = new Map();
    for (const [id, polygons] of shapes) {
      const area = (polygon) => Math.abs(ringArea(polygon[0])) / 2;
      const parts = polygons
        .map(([outer, ...holes]) => {
          const shell = simplifiedRing(outer);
          if (shell.length < 4 || ringArea(shell) === 0) return undefined;
          const inner = holes
            .map(simplifiedRing)
            .filter((ring) => ring.length >= 4 && Math.abs(ringArea(ring)) / 2 > minArea);
          return [shell, ...inner];
        })
        .filter((polygon) => polygon !== undefined)
        .sort((a, b) => area(b) - area(a));
      result.set(
        id,
        parts.filter((polygon, i) => i === 0 || area(polygon) >= minArea),
      );
    }
    return result;
  };

  for (;;) {
    const result = run();
    const lost = [...result].filter(([, polygons]) => polygons.length === 0).map(([id]) => id);
    if (lost.length === 0) return result;
    for (const id of lost) {
      if (kept.has(id)) throw new Error(`${id} has no area`);
      kept.add(id);
    }
  }
}

/** Douglas-Peucker; a closed line is split at its farthest point first. */
function simplifyOne(line, tolerance) {
  if (key(line[0]) !== key(line[line.length - 1])) return simplifyLine(line, tolerance);
  let far = 0;
  let distance = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const d = Math.hypot(line[i][0] - line[0][0], line[i][1] - line[0][1]);
    if (d > distance) [distance, far] = [d, i];
  }
  return [
    ...simplifyLine(line.slice(0, far + 1), tolerance).slice(0, -1),
    ...simplifyLine(line.slice(far), tolerance),
  ];
}

/** The area of a shape in square degrees, holes taken off. */
export const shapeArea = (polygons) =>
  polygons.reduce(
    (sum, [outer, ...holes]) =>
      sum +
      Math.abs(ringArea(outer)) / 2 -
      holes.reduce((all, hole) => all + Math.abs(ringArea(hole)) / 2, 0),
    0,
  );

const crossingAt = ([xa, ya], [xb, yb], y) => xa + ((xb - xa) * (y - ya)) / (yb - ya);

/** The intervals between the crossings of one line, by the even-odd rule. */
function paired(crossings) {
  crossings.sort((a, b) => a - b);
  const spans = [];
  for (let i = 0; i + 1 < crossings.length; i += 2) spans.push([crossings[i], crossings[i + 1]]);
  return spans;
}

/** The x intervals of a set of rings on the horizontal line at `y` (even-odd rule), sorted. */
function spansAt(rings, y) {
  const crossings = [];
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i++) {
      if (ring[i][1] > y !== ring[i + 1][1] > y)
        crossings.push(crossingAt(ring[i], ring[i + 1], y));
    }
  }
  return paired(crossings);
}

/**
 * The point that stands for a shape: the centre of its largest polygon, or, when that point falls
 * outside it (a crescent, a ring around a town), the middle of its widest part at that height.
 */
export function centreOf(polygons) {
  const largest = [...polygons].sort(
    (a, b) => Math.abs(ringArea(b[0])) - Math.abs(ringArea(a[0])),
  )[0];
  const [outer, ...holes] = largest;
  const [ox, oy] = outer[0];
  let twice = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < outer.length; i++) {
    const [ax, ay] = [outer[i][0] - ox, outer[i][1] - oy];
    const [bx, by] = [outer[i + 1][0] - ox, outer[i + 1][1] - oy];
    const cross = ax * by - bx * ay;
    twice += cross;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
  }
  const centre = [ox + x / (3 * twice), oy + y / (3 * twice)];
  if (pointInRing(centre, outer) && !holes.some((hole) => pointInRing(centre, hole))) return centre;
  const widest = spansAt(largest, centre[1]).sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  return widest === undefined ? outer[0] : [(widest[0] + widest[1]) / 2, centre[1]];
}

/** [west, south, east, north] of a shape. */
export function boxOf(polygons) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [outer] of polygons) {
    for (const [x, y] of outer) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
  }
  return box;
}

/**
 * For each shape, the id of the holder that covers the largest part of it, or null when at
 * least half of it is in no holder: a border drawn a little differently in the two sources must not
 * give a shape a holder it only touches. Measured on `LINES` horizontal lines per shape: exact along each line, so
 * holes and detached parts count. A tie between holders goes to the smaller id.
 */
const LINES = 200;
export function largestShare(shapes, holders) {
  const candidates = [...holders]
    .map(([id, polygons]) => ({ id, box: boxOf(polygons), rings: polygons.flat() }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const result = new Map();
  for (const [id, polygons] of shapes) {
    const [west, south, east, north] = boxOf(polygons);
    const own = spansByLine(polygons.flat(), south, north);
    const whole = own.flat().reduce((sum, [a, b]) => sum + b - a, 0);
    let held = 0;
    let best = null;
    let most = 0;
    for (const { id: holder, box, rings } of candidates) {
      if (box[0] >= east || box[2] <= west || box[1] >= north || box[3] <= south) continue;
      let covered = 0;
      spansByLine(rings, south, north).forEach((spans, line) => {
        for (const [a, b] of spans) {
          for (const [c, d] of own[line]) covered += Math.max(0, Math.min(b, d) - Math.max(a, c));
        }
      });
      held += covered;
      if (covered > most) [best, most] = [holder, covered];
    }
    result.set(id, held > whole / 2 ? best : null);
  }
  return result;
}

/** spansAt for `LINES` lines spread evenly from `south` to `north`, in one pass over the rings. */
function spansByLine(rings, south, north) {
  const step = (north - south) / LINES;
  const crossings = Array.from({ length: LINES }, () => []);
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i++) {
      const [a, b] = [ring[i], ring[i + 1]];
      const [low, high] = a[1] < b[1] ? [a[1], b[1]] : [b[1], a[1]];
      const last = Math.min(LINES - 1, Math.ceil((high - south) / step));
      for (let line = Math.max(0, Math.floor((low - south) / step) - 1); line <= last; line++) {
        const y = south + (line + 0.5) * step;
        if (a[1] > y !== b[1] > y) crossings[line].push(crossingAt(a, b, y));
      }
    }
  }
  return crossings.map(paired);
}
