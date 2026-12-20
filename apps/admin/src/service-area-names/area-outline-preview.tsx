import type { AreaMultiPolygon } from './types.ts';

const WIDTH = 640;
const HEIGHT = 320;
const PAD = 12;

/**
 * The polygons as one SVG path, fitted into the box: longitude and latitude on a plain
 * equirectangular projection, longitude shrunk by the cosine of the middle latitude so a city
 * keeps its shape. Null when there is no point.
 */
export function outlinePath(
  boundary: AreaMultiPolygon,
  width = WIDTH,
  height = HEIGHT,
): string | null {
  const points = boundary.coordinates.flat(2);
  if (points.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const shrink = Math.cos((((minY + maxY) / 2) * Math.PI) / 180);
  const spanX = Math.max((maxX - minX) * shrink, 1e-9);
  const spanY = Math.max(maxY - minY, 1e-9);
  const scale = Math.min((width - 2 * PAD) / spanX, (height - 2 * PAD) / spanY);
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  const at = ([x, y]: readonly [number, number]) =>
    `${(offsetX + (x - minX) * shrink * scale).toFixed(1)} ${(offsetY + (maxY - y) * scale).toFixed(1)}`;
  return boundary.coordinates
    .flatMap((polygon) =>
      polygon.filter((ring) => ring.length > 0).map((ring) => `M${ring.map(at).join('L')}Z`),
    )
    .join('');
}

/**
 * The outline the Check built from the bundled postal-area file, drawn without a map service: the
 * shape only, with the file's attribution under it. Decorative for a screen reader; the counts
 * beside it say what it shows.
 */
export function AreaOutlinePreview({
  boundary,
  label,
  caption,
}: {
  readonly boundary: AreaMultiPolygon;
  /** "Outline of Greater Brisbane". */
  readonly label: string;
  /** The source and licence line under the drawing. */
  readonly caption: string;
}) {
  const path = outlinePath(boundary);
  if (path === null) return null;
  return (
    <figure className="m-0 flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={label}
        className="h-auto w-full rounded-lg border border-line bg-subtle"
      >
        <path
          d={path}
          fillRule="evenodd"
          className="fill-accent/15 stroke-accent"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <figcaption className="text-xs text-fg-muted">{caption}</figcaption>
    </figure>
  );
}
