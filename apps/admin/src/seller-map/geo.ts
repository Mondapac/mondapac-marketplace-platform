// The projection of the seller map (Web Mercator, as Mapbox draws it), so that the circles sit on the
// same spot of the plain map and of the Mapbox one. Pure.

import type { Box, LngLat } from './types.ts';

/** Mapbox's zoom levels: at zoom 0 the world is 512 pixels wide. */
const TILE = 512;
/** Suburb size: the map says which postcode, never which street. */
export const MAX_ZOOM = 13;
export const MIN_ZOOM = 1;

export interface View {
  readonly centre: LngLat;
  readonly zoom: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
/** A point of the world, both parts from 0 to 1. */
export type World = readonly [number, number];
/** A point of the picture, in pixels from its top left corner. */
export type Pixel = readonly [number, number];

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

export function toWorld([lng, lat]: LngLat): World {
  const sin = Math.sin((clamp(lat, -85, 85) * Math.PI) / 180);
  return [lng / 360 + 0.5, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
}

export function toLngLat([x, y]: World): LngLat {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  return [(x - 0.5) * 360, lat];
}

/** Pixels per world at a zoom. */
export const scaleAt = (zoom: number): number => TILE * 2 ** zoom;

export function project(at: World, view: View, size: Size): Pixel {
  const scale = scaleAt(view.zoom);
  const [x, y] = toWorld(view.centre);
  return [(at[0] - x) * scale + size.width / 2, (at[1] - y) * scale + size.height / 2];
}

function unproject([left, top]: Pixel, view: View, size: Size): World {
  const scale = scaleAt(view.zoom);
  const [x, y] = toWorld(view.centre);
  return [x + (left - size.width / 2) / scale, y + (top - size.height / 2) / scale];
}

/** The view moved by a drag of so many pixels. */
export function panBy(view: View, dx: number, dy: number, size: Size): View {
  const [x, y] = unproject([size.width / 2 - dx, size.height / 2 - dy], view, size);
  return { ...view, centre: toLngLat([clamp(x, 0, 1), clamp(y, 0.02, 0.98)]) };
}

/** The view at another zoom, with the place under `at` staying under it. */
export function zoomAt(view: View, zoom: number, at: Pixel, size: Size): View {
  const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const [x, y] = unproject(at, view, size);
  const scale = scaleAt(next);
  return {
    zoom: next,
    centre: toLngLat([x - (at[0] - size.width / 2) / scale, y - (at[1] - size.height / 2) / scale]),
  };
}

/** The view that shows a whole box; a single point gets `closest`. */
export function fitBox(box: Box, size: Size, padding: number, closest = MAX_ZOOM): View {
  const [left, bottom] = toWorld([box[0], box[1]]);
  const [right, top] = toWorld([box[2], box[3]]);
  const room = (length: number) => Math.max(40, length - 2 * padding);
  const scale = Math.min(
    room(size.width) / Math.max(right - left, 1e-9),
    room(size.height) / Math.max(bottom - top, 1e-9),
  );
  return {
    centre: toLngLat([(left + right) / 2, (top + bottom) / 2]),
    zoom: clamp(Math.log2(scale / TILE), MIN_ZOOM, closest),
  };
}

/** The box a view shows. */
export function boxOfView(view: View, size: Size): Box {
  const [west, north] = toLngLat(unproject([0, 0], view, size));
  const [east, south] = toLngLat(unproject([size.width, size.height], view, size));
  return [west, south, east, north];
}

export const boxesMeet = (a: Box, b: Box): boolean =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export const joinBoxes = (boxes: readonly Box[]): Box | null =>
  boxes.length === 0
    ? null
    : [
        Math.min(...boxes.map((box) => box[0])),
        Math.min(...boxes.map((box) => box[1])),
        Math.max(...boxes.map((box) => box[2])),
        Math.max(...boxes.map((box) => box[3])),
      ];

type Ring = readonly LngLat[];
/** The two kinds of shape in the map files. */
export type Shape =
  | { readonly type: 'Polygon'; readonly coordinates: readonly Ring[] }
  | { readonly type: 'MultiPolygon'; readonly coordinates: readonly (readonly Ring[])[] };

const polygonsOf = (shape: Shape): readonly (readonly Ring[])[] =>
  shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates;

function boxOfRing(ring: Ring): Box {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng);
    south = Math.min(south, lat);
    east = Math.max(east, lng);
    north = Math.max(north, lat);
  }
  return [west, south, east, north];
}

const areaOf = (box: Box): number => (box[2] - box[0]) * (box[3] - box[1]);

/**
 * The box around the land a view should show: every part of the shapes but specks far out at sea,
 * which would shrink the rest of the picture. `smallest` is the share of the largest part.
 */
export function mainBox(shapes: readonly Shape[], smallest = 0.005): Box | null {
  const parts = shapes.flatMap((shape) =>
    polygonsOf(shape).flatMap(([outer]) => (outer === undefined ? [] : [boxOfRing(outer)])),
  );
  const largest = Math.max(0, ...parts.map(areaOf));
  return joinBoxes(parts.filter((box) => areaOf(box) >= largest * smallest));
}

/** The zoom whose pixels the paths of the shapes are written in. */
export const PATH_ZOOM = 10;
const PATH_SCALE = scaleAt(PATH_ZOOM);

/** An SVG path of a shape, in pixels of zoom {@link PATH_ZOOM} from `origin`. */
export function pathOf(shape: Shape, origin: World): string {
  return polygonsOf(shape)
    .flat()
    .map((ring) => {
      const points = ring.map((point) => {
        const [x, y] = toWorld(point);
        const left = ((x - origin[0]) * PATH_SCALE).toFixed(1);
        return `${left} ${((y - origin[1]) * PATH_SCALE).toFixed(1)}`;
      });
      return `M${points.join('L')}Z`;
    })
    .join('');
}

/** The transform that puts paths written from `origin` where the view shows them. */
export function pathTransform(origin: World, view: View, size: Size): string {
  const [x, y] = project(origin, view, size);
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${2 ** (view.zoom - PATH_ZOOM)})`;
}
