import { useId, useMemo } from 'react';
import {
  pathOf,
  pathTransform,
  PATH_ZOOM,
  project,
  toWorld,
  type Size,
  type View,
  type World,
} from './geo.ts';
import { groundPixels, MAX_RINGED, type PaintTone } from './layers.ts';
import type { MapCoverage } from './types.ts';
import type { PostcodeShape } from './use-map-files.ts';

/** Its colour, for a tone that is not the hatch (`--seller-map-far` is land far from the level). */
export const colourOf = (tone: PaintTone): string =>
  `var(--seller-map-${tone === 'far' ? 'far-off' : tone})`;

function Hatch({ id, scale = 1 }: { readonly id: string; readonly scale?: number }) {
  return (
    <defs>
      <pattern
        id={id}
        width="7"
        height="7"
        patternUnits="userSpaceOnUse"
        patternTransform={`scale(${scale}) rotate(45)`}
      >
        <rect width="7" height="7" className="seller-map-hatch-ground" />
        <path d="M0 0V7" className="seller-map-hatch-line" />
      </pattern>
    </defs>
  );
}
const useHatch = (): string => `hatch-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
const fillOf = (tone: PaintTone, hatch: string): string =>
  tone === 'sales-none' ? `url(#${hatch})` : colourOf(tone);

/** A circle filled with a colour of the map, in place of the ring by status. */
export function PaintedCircle({
  tone,
  radius,
}: {
  readonly tone: PaintTone;
  readonly radius: number;
}) {
  const hatch = useHatch();
  return (
    <>
      {tone === 'sales-none' ? <Hatch id={hatch} /> : null}
      <circle r={radius} style={{ fill: fillOf(tone, hatch) }} className="seller-map-painted" />
    </>
  );
}

/** The colours of the postcodes, over either map. A press on one opens it, as its row does. */
export function PaintLayer({
  shapes,
  origin,
  toneOf,
  titleOf,
  view,
  size,
  onOpen,
}: {
  readonly shapes: readonly PostcodeShape[];
  readonly origin: World;
  /** Null: not painted, outside the level. */
  readonly toneOf: (postcode: string) => PaintTone | null;
  readonly titleOf: (postcode: string) => string;
  readonly view: View;
  readonly size: Size;
  readonly onOpen: (postcode: string) => void;
}) {
  const hatch = useHatch();
  const painted = useMemo(
    () =>
      shapes.flatMap(({ postcode, shape }) => {
        const tone = toneOf(postcode);
        return tone === null ? [] : [{ postcode, tone, path: pathOf(shape, origin) }];
      }),
    [shapes, origin, toneOf],
  );
  return (
    <svg
      aria-hidden="true"
      data-paint-layer=""
      width={size.width}
      height={size.height}
      className="pointer-events-none absolute inset-0 block"
    >
      <Hatch id={hatch} scale={2 ** (PATH_ZOOM - view.zoom)} />
      <g transform={pathTransform(origin, view, size)}>
        {painted.map(({ postcode, tone, path }) => (
          <path
            key={postcode}
            d={path}
            data-paint={tone}
            fillRule="evenodd"
            vectorEffect="non-scaling-stroke"
            onClick={() => onOpen(postcode)}
            style={{ fill: fillOf(tone, hatch) }}
            className="seller-map-paint pointer-events-auto cursor-pointer"
          >
            <title>{titleOf(postcode)}</title>
          </path>
        ))}
      </g>
    </svg>
  );
}

/** Where the sellers are that the distance is measured to: a dot each, and circles while they are few. */
export function CoverageRings({
  coverage: { from, distances },
  view,
  size,
}: {
  readonly coverage: MapCoverage;
  readonly view: View;
  readonly size: Size;
}) {
  const ringed = from.length <= MAX_RINGED;
  return (
    <svg
      aria-hidden="true"
      data-coverage-rings=""
      width={size.width}
      height={size.height}
      className="pointer-events-none absolute inset-0 block"
    >
      {from.map(({ postcode, centre }) => {
        const [x, y] = project(toWorld(centre), view, size);
        const radius = (distance: number) =>
          groundPixels(distance, distances.unit, centre, view.zoom);
        return (
          <g key={postcode} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
            {ringed ? (
              <>
                <circle r={radius(distances.near)} className="seller-map-ring" />
                <circle
                  r={radius(distances.far)}
                  className="seller-map-ring"
                  strokeDasharray="5 4"
                />
              </>
            ) : null}
            <circle r={5.5} className="seller-map-dot" />
          </g>
        );
      })}
    </svg>
  );
}

/** A colour of the map in its legend. */
export function Swatch({ tone }: { readonly tone: PaintTone }) {
  return (
    <span
      aria-hidden="true"
      className={`h-3 w-4 shrink-0 rounded-xs border border-line ${tone === 'sales-none' ? 'seller-map-hatch' : ''}`}
      {...(tone === 'sales-none' ? {} : { style: { background: colourOf(tone) } })}
    />
  );
}
