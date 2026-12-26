'use client';

import { DESKTOP_QUERY, Icon, useMediaQuery } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
} from 'react';
import type { SellerMapConfig } from '../server/seller-map-config.ts';
import { numberFormat } from '../shared/intl.ts';
import { CircleLayer, StatusDot, type CirclePaint } from './circle-layer.tsx';
import { joinCircles, shares, splitView, spotsOf, type Circle, type Spot } from './circles.ts';
import { DrawnMap, OpenedShape, originOf } from './drawn-map.tsx';
import {
  boxesMeet,
  boxOfView,
  fitBox,
  mainBox,
  project,
  toWorld,
  zoomAt,
  type Shape,
  type View,
} from './geo.ts';
import type { PaintTone } from './layers.ts';
import { MapboxMap } from './mapbox-map.tsx';
import { CoverageRings, PaintLayer } from './paint-layer.tsx';
import { sellersOf, type Box, type LngLat, type MapCoverage, type MapTotals } from './types.ts';
import {
  fileOf,
  usePostcodeShapes,
  type MapOutlines,
  type PostcodeShape,
} from './use-map-files.ts';
import { useGestures, useMotion, useSize } from './use-map-view.ts';

/** From here the plain map draws the postcode borders. */
const BORDER_ZOOM = 6.5;
const TOUCH_QUERY = '(pointer: coarse)';
/** The closest view of an opened postcode without a shape. */
const NEAR_ZOOM = 11;
/** Half the room a place's name takes on the picture. */
const LABEL_WIDE = 52;
const LABEL_HIGH = 18;
const HINT_MS = 1_500;
const NOBODY: readonly PostcodeShape[] = [];

/** The theme in force, followed as the user or the system changes it. */
function useDark(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
      return () => observer.disconnect();
    },
    () => document.documentElement.getAttribute('data-theme') === 'dark',
    () => false,
  );
}

/** How long the focus follows a circle: a little more than the way back out takes. */
const FOLLOW_MS = 1_000;

export interface OpenedPlace {
  readonly postcode: string;
  /** The region whose file holds its shape; null in a Market without regions. */
  readonly region: string | null;
  readonly centre: LngLat | null;
}

/** What a view paints in place of the circles by status. */
export interface MapPaint {
  /** The colour and the words of a postcode; null outside the service area. Absent: circles only. */
  readonly postcodes?: {
    readonly toneOf: (postcode: string) => PaintTone | null;
    readonly titleOf: (postcode: string) => string;
  };
  /** Where there is no shape to paint; null: no circles at all. */
  readonly circles: CirclePaint | null;
  readonly coverage?: MapCoverage;
  /** Stands under the map, in place of the statuses over it. */
  readonly legend: ReactNode;
}

export interface SellerMapHandle {
  /** Puts the focus on the circle that holds a place, or on the map. */
  readonly focusCircle: (code: string | null) => void;
  /** Moves the picture to a place, without opening it. */
  readonly show: (centre: LngLat) => void;
}

function MapButton({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-11 items-center justify-center border-line bg-surface text-lg text-fg not-first:border-t hover:bg-muted focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-focus lg:size-[34px]"
    >
      {children}
    </button>
  );
}

/** The counts of the level by status, in the colours of the ring. */
function Legend({ totals }: { readonly totals: MapTotals }) {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  return (
    <ul
      aria-label={t('legend')}
      className="flex flex-wrap gap-x-4 gap-y-1 border-b border-line px-3 py-2 text-xs text-fg-secondary"
    >
      {shares(totals.total.counts, totals.selling).map(({ tone, count }) => (
        <li key={tone} className="flex items-center gap-1.5">
          <StatusDot tone={tone} />
          {t(`status.${tone}`)}{' '}
          <span className="tabular-nums">{numberFormat(locale, {}).format(count)}</span>
        </li>
      ))}
      {totals.rowKind === 'area' && (totals.postcodes?.length ?? 0) > 0 ? (
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full border border-dashed border-fg"
          />
          {t('outside')}
        </li>
      ) : null}
    </ul>
  );
}

/**
 * The map of one level: a picture (Mapbox, or the plain one of this site) under circles that are
 * buttons. Zooming and moving only join or split circles; a circle, never the zoom, changes the level.
 */
export function SellerMap({
  ref,
  marketId,
  mapbox,
  outlines,
  totals,
  opened,
  busy,
  overlay,
  paint = null,
  onOpen,
  onSplit,
}: {
  readonly ref?: Ref<SellerMapHandle>;
  readonly marketId: string;
  /** Null: no token, or the Market's switch is off. */
  readonly mapbox: SellerMapConfig | null;
  readonly outlines: MapOutlines;
  readonly totals: MapTotals;
  readonly opened: OpenedPlace | null;
  readonly busy: boolean;
  /** A message in place of circles, such as "No sellers yet". */
  readonly overlay: ReactNode;
  /** Null: the sellers by status. */
  readonly paint?: MapPaint | null;
  readonly onOpen: (spot: Pick<Spot, 'kind' | 'code'>) => void;
  /** A joined circle was zoomed in on: nothing opened. */
  readonly onSplit: (circle: Circle) => void;
}) {
  const t = useTranslations('analytics.seller-map');
  // The same level read again (another period) is the same scope: the picture stays where it is.
  const scopeKey = JSON.stringify(totals.scope);
  const scope = useMemo(() => JSON.parse(scopeKey) as MapTotals['scope'], [scopeKey]);
  const frame = useRef<HTMLDivElement>(null);
  const size = useSize(frame);
  const dark = useDark();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const touch = useMediaQuery(TOUCH_QUERY);
  const reach = touch || !desktop ? 22 : 0;
  const [failed, setFailed] = useState(false);
  const street = mapbox !== null && !failed;

  // A painted service area is framed by its shapes: around the middles its edges would be cut off.
  const paintedFile = usePostcodeShapes(
    marketId,
    paint?.postcodes === undefined ? [] : [fileOf(scope.region)],
  ).get(fileOf(scope.region));
  const paintedBox = useMemo(() => {
    const postcodes = paint?.postcodes;
    if (postcodes === undefined || paintedFile === undefined) return null;
    const inside = paintedFile.filter(({ postcode }) => postcodes.toneOf(postcode) !== null);
    return mainBox(inside.map(({ shape }) => shape));
  }, [paint, paintedFile]);
  const paintedKey = JSON.stringify(paintedBox);

  const home = useMemo((): View => {
    const painted = JSON.parse(paintedKey) as Box | null;
    if (painted !== null) return fitBox(painted, size, 16);
    const shapesOf = (region: string | null): Shape[] =>
      outlines.outlines
        .filter((outline) => region === null || outline.region === region)
        .map((outline) => outline.shape);
    const box =
      (scope.level === 'area' ? null : mainBox(shapesOf(scope.region))) ??
      scope.box ??
      ([-170, -55, 170, 70] as const);
    return fitBox(box, size, scope.level === 'area' ? 36 : 16);
  }, [outlines, scope, size, paintedKey]);
  const motion = useMotion(home);
  const { view, show, moveTo } = motion;
  const [hint, setHint] = useState(false);
  useGestures(
    frame,
    size,
    motion,
    useCallback(() => setHint(true), []),
  );
  useEffect(() => {
    if (!hint) return undefined;
    const timer = setTimeout(() => setHint(false), HINT_MS);
    return () => clearTimeout(timer);
  }, [hint]);

  // The files the picture needs: the region of the opened postcode, and close by, on the plain map,
  // every region in view.
  const near = useMemo(() => {
    const seen = boxOfView(view, size);
    return !street && view.zoom >= BORDER_ZOOM
      ? outlines.outlines
          .filter(({ box }) => boxesMeet(box, seen))
          .map(({ region }) => fileOf(region))
      : [];
  }, [street, view, size, outlines]);
  const nearKey = near.join(',');
  const shapes = usePostcodeShapes(marketId, [
    ...near,
    ...(opened === null ? [] : [fileOf(opened.region)]),
  ]);
  const areaShapes = paint?.postcodes === undefined ? NOBODY : paintedFile;
  const origin = useMemo(() => originOf(outlines), [outlines]);
  const borders = useMemo(
    () =>
      nearKey === ''
        ? NOBODY
        : nearKey.split(',').flatMap((region) => [...(shapes.get(region) ?? NOBODY)]),
    [shapes, nearKey],
  );
  const openedShape =
    opened === null
      ? null
      : (shapes.get(fileOf(opened.region))?.find((one) => one.postcode === opened.postcode) ??
        null);

  // What the picture is framed on; a change moves it there, and nothing else does.
  const target = useMemo((): View => {
    if (openedShape !== null) return fitBox(mainBox([openedShape.shape])!, size, 90);
    if (opened?.centre != null) return { centre: opened.centre, zoom: NEAR_ZOOM };
    return home;
  }, [opened, openedShape, home, size]);
  const framed = useRef({ target, scope });
  useEffect(() => {
    const before = framed.current;
    if (before.target === target) return;
    framed.current = { target, scope };
    // The same level in a window of another width: no journey.
    if (before.scope === scope && opened === null) show(target);
    else moveTo(target);
  }, [target, scope, opened, show, moveTo]);

  // Painted postcodes stand for their circles; without their shapes (a file that failed) the circles
  // come back, and while the file is on its way there is neither.
  const byCircle = paint === null || (paint.circles !== null && areaShapes?.length === 0);
  const spots = useMemo(() => (byCircle ? spotsOf(totals) : []), [byCircle, totals]);
  // Joined by quarter steps of the zoom, so that a move of the map recounts nothing.
  const step = Math.floor(view.zoom * 4) / 4;
  const circles = useMemo(() => joinCircles(spots, step, reach), [spots, step, reach]);

  const focusOn = useCallback((code: string | null) => {
    const circle = [...(frame.current?.querySelectorAll<HTMLElement>('[data-circle]') ?? [])].find(
      (one) => code !== null && one.dataset.circle?.split(' ').includes(code) === true,
    );
    (circle ?? frame.current)?.focus({ preventScroll: circle !== undefined });
  }, []);
  const focused = useRef<{ code: string | null; until: number } | null>(null);
  useImperativeHandle(ref, () => ({
    focusCircle: (code) => {
      focused.current = { code, until: performance.now() + FOLLOW_MS };
      focusOn(code);
    },
    show: (centre) => {
      frame.current?.focus();
      moveTo({ centre, zoom: Math.max(view.zoom, NEAR_ZOOM - 1) });
    },
  }));
  // On the way back out the circle can join another and be gone: the focus goes on to that one.
  useLayoutEffect(() => {
    if (focused.current === null) return;
    if (performance.now() > focused.current.until) focused.current = null;
    else if (document.activeElement === document.body) focusOn(focused.current.code);
  }, [circles, focusOn]);

  const zoomBy = (by: number) =>
    moveTo(zoomAt(view, view.zoom + by, [size.width / 2, size.height / 2], size));
  // The names of places without sellers, only where they cover no circle and no other name.
  const taken = circles.map((circle) => {
    const [x, y] = project(circle.at, view, size);
    // The name of a circle stands under it.
    return { x, y, wide: Math.max(circle.radius, LABEL_WIDE), high: circle.radius + LABEL_HIGH };
  });
  const empty = totals.rows.flatMap(({ kind, code, name, centre, counts }) => {
    if ((kind !== 'region' && kind !== 'area') || centre === null || sellersOf(counts) > 0) {
      return [];
    }
    const [x, y] = project(toWorld(centre), view, size);
    const free = taken.every(
      (one) =>
        Math.abs(x - one.x) > one.wide + LABEL_WIDE || Math.abs(y - one.y) > one.high + LABEL_HIGH,
    );
    if (!free) return [];
    taken.push({ x, y, wide: LABEL_WIDE, high: LABEL_HIGH });
    return [{ code, name: name ?? code, x, y }];
  });

  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface">
      {paint === null ? <Legend totals={totals} /> : null}
      <div
        ref={frame}
        role="group"
        aria-label={t('map-label', { place: scope.name })}
        aria-busy={busy}
        tabIndex={-1}
        className="relative h-[55svh] min-h-80 touch-pan-y select-none overflow-clip bg-(--seller-map-sea) outline-none focus-visible:outline-2 focus-visible:outline-focus lg:h-[clamp(360px,calc(100svh-29rem),640px)]"
      >
        {street ? (
          <MapboxMap
            key={dark ? 'dark' : 'light'}
            token={mapbox.token}
            style={dark ? mapbox.darkStyle : mapbox.lightStyle}
            view={view}
            size={size}
            onFail={() => setFailed(true)}
          />
        ) : (
          <DrawnMap
            outlines={outlines}
            shapes={borders}
            region={scope.region}
            view={view}
            size={size}
          />
        )}
        {paint?.postcodes === undefined || areaShapes === undefined ? null : (
          <PaintLayer
            shapes={areaShapes}
            origin={origin}
            {...paint.postcodes}
            view={view}
            size={size}
            onOpen={(code) => onOpen({ kind: 'postcode', code })}
          />
        )}
        {paint?.coverage === undefined ? null : (
          <CoverageRings coverage={paint.coverage} view={view} size={size} />
        )}
        {openedShape === null ? null : <OpenedShape shape={openedShape} view={view} size={size} />}
        {street || overlay !== null
          ? null
          : empty.map(({ code, name, x, y }) => (
              <span
                key={code}
                aria-hidden="true"
                style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
                className="seller-map-label pointer-events-none absolute start-0 top-0 whitespace-nowrap text-center text-xs"
              >
                <span className="block text-sm font-semibold">{name}</span>
                {t('none-here')}
              </span>
            ))}
        <CircleLayer
          circles={circles}
          view={view}
          size={size}
          reach={reach}
          selling={totals.selling}
          opened={opened?.postcode ?? null}
          labels={!street}
          postcodeLabel={totals.settings.postcodeLabel}
          paint={paint?.circles ?? null}
          onPick={(circle) => {
            const [first] = circle.members;
            const next = circle.members.length === 1 ? null : splitView(circle, view, reach);
            if (next === null) onOpen(first!);
            else {
              moveTo(next);
              onSplit(circle);
            }
          }}
        />
        {hint ? (
          <p
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 bottom-10 mx-auto w-fit rounded-md border border-line bg-surface px-3 py-2 text-sm text-fg"
          >
            {t('two-fingers')}
          </p>
        ) : null}
        {overlay === null ? null : (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <div className="pointer-events-auto rounded-lg border border-line bg-surface">
              {overlay}
            </div>
          </div>
        )}
        <div
          role="group"
          aria-label={t('controls.label')}
          className="absolute end-2.5 top-2.5 flex flex-col overflow-hidden rounded-md border border-line shadow-(--mp-shadow-elevation-floating)"
        >
          <MapButton label={t('controls.in')} onClick={() => zoomBy(1)}>
            +
          </MapButton>
          <MapButton label={t('controls.out')} onClick={() => zoomBy(-1)}>
            {'\u2212'}
          </MapButton>
          <MapButton label={t('controls.home', { place: scope.name })} onClick={() => moveTo(home)}>
            <Icon name="home" />
          </MapButton>
        </div>
      </div>
      {mapbox !== null && failed ? (
        <p role="status" className="border-t border-line px-3 py-2 text-sm text-fg">
          {t('street-map-failed')}
        </p>
      ) : null}
      {paint === null ? null : <div className="border-t border-line px-3 py-2">{paint.legend}</div>}
      {paint?.postcodes !== undefined && paint.circles === null && areaShapes?.length === 0 ? (
        <p role="status" className="border-t border-line px-3 py-2 text-sm text-fg">
          {t('shapes-failed')}
        </p>
      ) : null}
      <p className="border-t border-line px-3 py-2 text-xs text-fg-muted">
        {byCircle ? t('credit') : t('credit-shapes')}
        {outlines.attribution === null
          ? null
          : ` ${t('credit-boundaries', { source: outlines.attribution })}`}
      </p>
    </div>
  );
}
