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
/** An amount that is not shown: dots, so that it is not taken for the lightest step. */
function Dots({ id, scale = 1 }: { readonly id: string; readonly scale?: number }) {
  return (
    <defs>
      <pattern
        id={id}
        width="5"
        height="5"
        patternUnits="userSpaceOnUse"
        patternTransform={`scale(${scale})`}
      >
        <rect width="5" height="5" className="seller-map-hatch-ground" />
        <circle cx="2.5" cy="2.5" r="1.1" className="seller-map-dots-dot" />
      </pattern>
    </defs>
  );
}
const usePattern = (): string => `pattern-${useId().replace(/[^A-Za-z0-9]/g, '')}`;
const isPattern = (tone: PaintTone): boolean => tone === 'sales-none' || tone === 'unknown';
const fillOf = (tone: PaintTone, pattern: string): string =>
  isPattern(tone) ? `url(#${pattern})` : colourOf(tone);

/** A circle filled with a colour of the map, in place of the ring by status. */
export function PaintedCircle({
  tone,
  radius,
}: {
  readonly tone: PaintTone;
  readonly radius: number;
}) {
  const pattern = usePattern();
  return (
    <>
      {tone === 'sales-none' ? <Hatch id={pattern} /> : null}
      {tone === 'unknown' ? <Dots id={pattern} /> : null}
      <circle r={radius} style={{ fill: fillOf(tone, pattern) }} className="seller-map-painted" />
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
  const pattern = usePattern();
  const dots = `${pattern}-dots`;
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
      <Hatch id={pattern} scale={2 ** (PATH_ZOOM - view.zoom)} />
      <Dots id={dots} scale={2 ** (PATH_ZOOM - view.zoom)} />
      <g transform={pathTransform(origin, view, size)}>
        {painted.map(({ postcode, tone, path }) => (
          <path
            key={postcode}
            d={path}
            data-paint={tone}
            fillRule="evenodd"
            vectorEffect="non-scaling-stroke"
            onClick={() => onOpen(postcode)}
            style={{ fill: fillOf(tone, tone === 'unknown' ? dots : pattern) }}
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
      className={`h-3 w-4 shrink-0 rounded-xs border border-line ${tone === 'sales-none' ? 'seller-map-hatch' : tone === 'unknown' ? 'seller-map-dots' : ''}`}
      {...(isPattern(tone)
        ? {}
        : // As see-through as the paint of the map.
          { style: { background: `color-mix(in srgb, ${colourOf(tone)} 82%, transparent)` } })}
    />
  );
}
