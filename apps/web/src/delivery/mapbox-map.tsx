'use client';

// The Deliver to modal's map (ADR-0048): Mapbox GL JS behind `DeliveryMapProps`.
// The library (its CSP build, with the worker served from this site) is one chunk loaded only when
// the modal opens. The pin is our own button so it keeps its label and arrow-key moves (Mapbox's
// draggable marker has neither); the area, the accuracy ring and the colours come from the props
// and the site's tokens, not from code. If the map cannot start (no WebGL, a bad token), `onFail`
// tells the box around it, which says so in words.

import 'mapbox-gl/dist/mapbox-gl.css';
import type { Feature, MultiPolygon, Point } from 'geojson';
import type mapboxgl from 'mapbox-gl';
import type { GeoJSONSource, Map as GlMap, Marker as GlMarker } from 'mapbox-gl';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons/icon.tsx';
import type { AreaShape, GeoPoint } from '../storefront/types.ts';

type Gl = typeof mapboxgl & { workerUrl: string };

/** What the map's pin is for. */
export type PinMode = 'move' | 'set' | 'view' | 'none';

/** What the modal gives a map. Another map provider would take the same props. */
export interface DeliveryMapProps {
  readonly areaName: string;
  /** The area's outline; empty draws none (not loaded yet, or no area open). */
  readonly boundary: AreaShape;
  /** The outline's credit line, for the map's attribution; null or absent shows none. */
  readonly credit?: string | null | undefined;
  readonly point: GeoPoint;
  /** The pin is outside the delivery area (it turns red). */
  readonly outside: boolean;
  /** Shows the accuracy ring of a device location. */
  readonly accuracy: boolean;
  /**
   * `move` (the default): the buyer moves the pin. `set`: no pin yet, a tap on the map sets one.
   * `view`: the pin only shows a place. `none`: no pin, and a tap does nothing.
   */
  readonly pin?: PinMode;
  readonly onMove: (point: GeoPoint) => void;
  /** The map could not start. */
  readonly onFail: () => void;
}

export interface MapboxMapProps extends DeliveryMapProps {
  /** Public Mapbox token (MAPBOX_MAP_TOKEN). */
  readonly token: string;
  /** Mapbox style URL (MAPBOX_MAP_STYLE). */
  readonly style: string;
}

/** Served from public/vendor/, copied there by scripts/copy-map-worker.mjs when server.mjs starts. */
export const WORKER_URL = '/vendor/mapbox-gl-csp-worker.js';
const START_ZOOM = 14;
const MIN_ZOOM = 8;
const MAX_ZOOM = 18;
/** Screen pixels an arrow key moves the pin. */
const KEY_STEP = 24;
/** The accuracy ring of a device location, in screen pixels. */
const RING_PX = 26;
/** When the map follows the pin, the tip sits this far below the centre, leaving room for its head. */
const FOLLOW_OFFSET: [number, number] = [0, 28];
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

let library: Promise<Gl> | undefined;

/** The CSP build of Mapbox GL JS, loaded once. */
export function loadMapbox(): Promise<Gl> {
  library ??= import('mapbox-gl/dist/mapbox-gl-csp.js').then(({ default: gl }) => {
    gl.workerUrl = WORKER_URL;
    return gl;
  });
  return library;
}

const lngLat = (point: GeoPoint): [number, number] => [point.lng, point.lat];

/** A site colour token for the map's paint, which cannot read CSS variables itself. */
function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** The outline as GeoJSON; every ring is closed, as the format asks. */
function areaShape(boundary: AreaShape): Feature<MultiPolygon> {
  const coordinates = boundary.map((polygon) =>
    polygon.map((points) => {
      const ring = points.map(lngLat);
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first);
      return ring;
    }),
  );
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates } };
}

function pointShape(point: GeoPoint): Feature<Point> {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: lngLat(point) },
  };
}

/**
 * The area's fill and dashed line, under the accuracy ring when it exists. The outline's credit
 * goes to Mapbox's own attribution (the (i) control), where its terms already put the map's.
 */
function drawArea(live: GlMap, boundary: AreaShape, credit: string | null | undefined) {
  const area = token('--sf-teal', '#0e5a57');
  const before = live.getLayer('lm-ring') ? 'lm-ring' : undefined;
  live.addSource('lm-area', {
    type: 'geojson',
    data: areaShape(boundary),
    ...(credit ? { attribution: credit } : {}),
  });
  live.addLayer(
    {
      id: 'lm-area-fill',
      type: 'fill',
      source: 'lm-area',
      paint: { 'fill-color': area, 'fill-opacity': 0.12 },
    },
    before,
  );
  live.addLayer(
    {
      id: 'lm-area-line',
      type: 'line',
      source: 'lm-area',
      // Dashed, as in the legend.
      paint: { 'line-color': area, 'line-width': 2, 'line-dasharray': [3, 2.5] },
    },
    before,
  );
}

/** Runs `then` once the style is ready (now, or on its load). */
function whenStyled(map: GlMap, then: () => void) {
  if (map.isStyleLoaded()) then();
  else map.once('load', then);
}

/** The pin as its mode asks: absent, shown only, or the buyer's to move. */
function setPinMode(button: HTMLButtonElement, mode: PinMode) {
  button.hidden = mode === 'set' || mode === 'none';
  button.disabled = mode === 'view';
  if (mode === 'view') button.setAttribute('aria-hidden', 'true');
  else button.removeAttribute('aria-hidden');
}

export function MapboxMap(props: MapboxMapProps) {
  const {
    token: accessToken,
    style,
    areaName,
    boundary,
    credit,
    point,
    outside,
    accuracy,
    pin: mode = 'move',
    onMove,
    onFail,
  } = props;
  const t = useTranslations('deliver');
  const canvas = useRef<HTMLDivElement>(null);
  const map = useRef<GlMap | null>(null);
  const marker = useRef<GlMarker | null>(null);
  const pin = useRef<HTMLButtonElement | null>(null);
  // The latest props for the map's own event handlers, which are bound once.
  const latest = useRef({ point, onMove, onFail, boundary, credit, accuracy, mode });
  useEffect(() => {
    latest.current = { point, onMove, onFail, boundary, credit, accuracy, mode };
  });
  /** The credit the drawn area's source carries (a source's attribution is set when it is added). */
  const drawnCredit = useRef<string | null>(null);
  const latestLabel = useRef(t('pin'));
  const [zoom, setZoom] = useState(START_ZOOM);
  const pinLabel = t('pin');

  useEffect(() => {
    let gone = false;
    let created: GlMap | null = null;
    loadMapbox().then(
      (gl) => {
        if (gone || !canvas.current) return;
        const start = latest.current.point;
        try {
          created = new gl.Map({
            container: canvas.current,
            accessToken,
            style,
            center: lngLat(start),
            zoom: START_ZOOM,
            minZoom: MIN_ZOOM,
            maxZoom: MAX_ZOOM,
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
            // A double tap would also move the pin twice; the zoom buttons and pinch still zoom.
            doubleClickZoom: false,
            // The pin and the zoom buttons take the keys; the canvas is not a second tab stop.
            keyboard: false,
          });
        } catch {
          latest.current.onFail();
          return;
        }
        const live = created;
        live.touchZoomRotate.disableRotation();
        // The pin: a real button, so it has a name and takes the arrow keys.
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'lmpin';
        button.setAttribute('aria-label', latestLabel.current);
        button.innerHTML =
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>';
        button.addEventListener('keydown', (event) => {
          const step = ARROWS[event.key];
          if (!step || latest.current.mode !== 'move') return;
          event.preventDefault();
          event.stopPropagation();
          const at = live.project(lngLat(latest.current.point));
          const next = live.unproject([at.x + step[0] * KEY_STEP, at.y + step[1] * KEY_STEP]);
          latest.current.onMove({ lat: next.lat, lng: next.lng });
        });
        pin.current = button;
        setPinMode(button, latest.current.mode);
        const placed = new gl.Marker({
          element: button,
          draggable: latest.current.mode === 'move',
          anchor: 'bottom',
        })
          .setLngLat(lngLat(start))
          .addTo(live);
        // Live while dragged, so the pin turns red as it leaves the area.
        const dragged = () => {
          const at = placed.getLngLat();
          latest.current.onMove({ lat: at.lat, lng: at.lng });
        };
        placed.on('drag', dragged);
        placed.on('dragend', dragged);
        marker.current = placed;
        live.on('click', (event) => {
          if (latest.current.mode === 'view' || latest.current.mode === 'none') return;
          latest.current.onMove({ lat: event.lngLat.lat, lng: event.lngLat.lng });
        });
        live.on('zoomend', () => setZoom(live.getZoom()));
        // A bad token or style fails before the map loads: there is no map then. Later
        // errors (one tile) leave the map as it is.
        let started = false;
        let given = false;
        live.on('error', () => {
          if (started || given || gone) return;
          given = true;
          // First, while the pin still holds the focus it may have.
          latest.current.onFail();
          live.remove();
          created = null;
          map.current = null;
        });
        live.on('load', () => {
          started = true;
          drawArea(live, latest.current.boundary, latest.current.credit);
          drawnCredit.current = latest.current.credit ?? null;
          live.addSource('lm-ring', { type: 'geojson', data: pointShape(latest.current.point) });
          live.addLayer({
            id: 'lm-ring',
            type: 'circle',
            source: 'lm-ring',
            layout: { visibility: latest.current.accuracy ? 'visible' : 'none' },
            paint: {
              'circle-radius': RING_PX,
              'circle-color': token('--sf-lagoon', '#237a72'),
              'circle-opacity': 0.15,
              'circle-stroke-color': token('--sf-lagoon', '#237a72'),
              'circle-stroke-width': 1,
            },
          });
        });
        map.current = live;
      },
      () => {
        if (!gone) latest.current.onFail();
      },
    );
    return () => {
      gone = true;
      created?.remove();
      map.current = null;
      marker.current = null;
      pin.current = null;
    };
  }, [accessToken, style]);

  // A new language relabels the pin without rebuilding the map.
  useEffect(() => {
    latestLabel.current = pinLabel;
    pin.current?.setAttribute('aria-label', pinLabel);
  }, [pinLabel]);

  // A new pick moves the pin and, when it leaves the view, the map.
  useEffect(() => {
    const live = map.current;
    marker.current?.setLngLat(lngLat(point));
    if (!live) return;
    // Not `essential`, so Mapbox jumps without animation when the buyer asks for reduced motion.
    if (!live.getBounds()?.contains(lngLat(point)))
      live.easeTo({ center: lngLat(point), offset: FOLLOW_OFFSET });
    whenStyled(live, () => {
      live.getSource<GeoJSONSource>('lm-ring')?.setData(pointShape(point));
    });
  }, [point]);

  useEffect(() => {
    pin.current?.classList.toggle('out', outside);
  }, [outside]);

  useEffect(() => {
    if (pin.current) setPinMode(pin.current, mode);
    marker.current?.setDraggable(mode === 'move');
  }, [mode]);

  useEffect(() => {
    const live = map.current;
    if (!live) return;
    whenStyled(live, () => {
      if (live.getLayer('lm-ring'))
        live.setLayoutProperty('lm-ring', 'visibility', accuracy ? 'visible' : 'none');
    });
  }, [accuracy]);

  useEffect(() => {
    const live = map.current;
    if (!live) return;
    whenStyled(live, () => {
      const source = live.getSource<GeoJSONSource>('lm-area');
      if (source === undefined) return;
      if (drawnCredit.current === (credit ?? null)) {
        source.setData(areaShape(boundary));
        return;
      }
      // A new credit needs a new source: Mapbox reads a source's attribution when it is added.
      live.removeLayer('lm-area-line');
      live.removeLayer('lm-area-fill');
      live.removeSource('lm-area');
      drawArea(live, boundary, credit);
      drawnCredit.current = credit ?? null;
    });
  }, [boundary, credit]);

  return (
    <div
      className="lmreal"
      role="group"
      aria-label={t(mode === 'move' ? 'map' : 'map-area', { area: areaName })}
    >
      <div className="lmgl" ref={canvas} />
      {mode === 'move' || mode === 'set' ? <div className="lmhint">{t('hint')}</div> : null}
      <div className="lmzoom">
        <button
          type="button"
          aria-label={t('zoom-in')}
          aria-disabled={zoom >= MAX_ZOOM}
          onClick={() => map.current?.zoomIn()}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          aria-label={t('zoom-out')}
          aria-disabled={zoom <= MIN_ZOOM}
          onClick={() => map.current?.zoomOut()}
        >
          <Icon name="minus" />
        </button>
      </div>
      <div className="lmlegend">
        <i aria-hidden="true" />
        {t('legend')}
      </div>
    </div>
  );
}
