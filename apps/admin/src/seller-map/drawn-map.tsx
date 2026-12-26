import { useMemo } from 'react';
import { pathOf, pathTransform, toWorld, type Size, type View, type World } from './geo.ts';
import type { MapOutlines, PostcodeShape } from './use-map-files.ts';

/** Where the paths of a Market are counted from: near its land, so that they stay short numbers. */
export function originOf(outlines: MapOutlines): World {
  const [first] = outlines.outlines;
  return first === undefined ? [0.5, 0.5] : toWorld([first.box[0], first.box[3]]);
}

/**
 * The plain map: land, region borders and, close by, postcode borders, from this site's own light
 * shapes. It is what the page shows without a Mapbox token, and when Mapbox cannot be reached.
 */
export function DrawnMap({
  outlines,
  shapes,
  region,
  view,
  size,
}: {
  readonly outlines: MapOutlines;
  /** Postcode shapes to draw; none from far away, where they would be a grey smudge. */
  readonly shapes: readonly PostcodeShape[];
  /** The region of the level: the others step back. Null at the country level. */
  readonly region: string | null;
  readonly view: View;
  readonly size: Size;
}) {
  const origin = useMemo(() => originOf(outlines), [outlines]);
  const land = useMemo(
    () =>
      outlines.outlines.map((outline) => ({
        region: outline.region,
        path: pathOf(outline.shape, origin),
      })),
    [outlines, origin],
  );
  const postcodes = useMemo(
    () => shapes.map(({ postcode, shape }) => ({ postcode, path: pathOf(shape, origin) })),
    [shapes, origin],
  );
  return (
    <svg
      aria-hidden="true"
      data-drawn-map=""
      width={size.width}
      height={size.height}
      className="pointer-events-none absolute inset-0 block"
    >
      <g transform={pathTransform(origin, view, size)}>
        {land.map(({ region: code, path }) => (
          <path
            key={code ?? 'all'}
            d={path}
            fillRule="evenodd"
            vectorEffect="non-scaling-stroke"
            className={region !== null && code !== region ? 'seller-map-other' : 'seller-map-land'}
          />
        ))}
        {postcodes.map(({ postcode, path }) => (
          <path
            key={postcode}
            d={path}
            fillRule="evenodd"
            vectorEffect="non-scaling-stroke"
            className="seller-map-border"
          />
        ))}
      </g>
    </svg>
  );
}

/** The outline of the opened postcode, over either map. */
export function OpenedShape({
  shape,
  view,
  size,
}: {
  readonly shape: PostcodeShape;
  readonly view: View;
  readonly size: Size;
}) {
  const { origin, path } = useMemo(() => {
    const rings =
      shape.shape.type === 'Polygon' ? shape.shape.coordinates : shape.shape.coordinates[0]!;
    const from = toWorld(rings[0]![0]!);
    return { origin: from, path: pathOf(shape.shape, from) };
  }, [shape]);
  return (
    <svg
      aria-hidden="true"
      data-opened-shape={shape.postcode}
      width={size.width}
      height={size.height}
      className="pointer-events-none absolute inset-0 block"
    >
      <path
        d={path}
        transform={pathTransform(origin, view, size)}
        fillRule="evenodd"
        vectorEffect="non-scaling-stroke"
        className="seller-map-opened"
      />
    </svg>
  );
}
