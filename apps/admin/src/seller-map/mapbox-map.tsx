'use client';

// Mapbox under the circles of the seller map (ADR-0074): a still picture that follows the page's
// own view. It takes no gesture, no figure and no seller: Mapbox gets the area in view, the IP
// address and its own random id, nothing of ours. The library is its CSP build with the worker of
// this site, loaded only on this page and only with a token.

import 'mapbox-gl/dist/mapbox-gl.css';
import type mapboxgl from 'mapbox-gl';
import type { Map as GlMap } from 'mapbox-gl';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { MAP_WORKER_PATH } from '../server/seller-map-config.ts';
import type { Size, View } from './geo.ts';

type Gl = typeof mapboxgl & { workerUrl: string };

/** A map that has not drawn by then gives way to the plain one. */
const START_MS = 15_000;
/** Shops and other places of interest: they would drown the sellers. */
const PLACES_OF_INTEREST = 'poi_label';

let library: Promise<Gl> | undefined;

/** The CSP build of Mapbox GL JS, loaded once; a failed load is tried again on the next map. */
function loadMapbox(): Promise<Gl> {
  library ??= import('mapbox-gl/dist/mapbox-gl-csp.js').then(({ default: gl }) => {
    gl.workerUrl = MAP_WORKER_PATH;
    return gl;
  });
  library.catch(() => {
    library = undefined;
  });
  return library;
}

const camera = ({ centre, zoom }: View) => ({
  center: [centre[0], centre[1]] as [number, number],
  zoom,
});

export function MapboxMap({
  token,
  style,
  view,
  size,
  onFail,
}: {
  readonly token: string;
  readonly style: string;
  readonly view: View;
  readonly size: Size;
  /** The map cannot start: no WebGL, no network, a refused token. Called once. */
  readonly onFail: () => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const map = useRef<GlMap | null>(null);
  const latest = useRef({ view, onFail });
  // Before the browser goes on: the library may arrive right after a new view, and starts with this one.
  useLayoutEffect(() => {
    latest.current = { view, onFail };
  });

  useEffect(() => {
    let over = false;
    let live: GlMap | null = null;
    let started = false;
    const end = () => {
      over = true;
      clearTimeout(timer);
      // Frees the WebGL context: a browser keeps only a few.
      live?.remove();
      map.current = null;
    };
    const fail = () => {
      if (over || started) return;
      end();
      latest.current.onFail();
    };
    const timer = setTimeout(fail, START_MS);
    loadMapbox().then((gl) => {
      if (over || canvas.current === null) return;
      try {
        live = new gl.Map({
          container: canvas.current,
          accessToken: token,
          style,
          ...camera(latest.current.view),
          projection: 'mercator',
          interactive: false,
          fadeDuration: 0,
          performanceMetricsCollection: false,
        });
      } catch {
        fail();
        return;
      }
      map.current = live;
      // A bad token or style fails before the first load; later errors (one tile) change nothing.
      live.on('error', fail);
      live.on('style.load', () => {
        for (const layer of live?.getStyle()?.layers ?? []) {
          if ('source-layer' in layer && layer['source-layer'] === PLACES_OF_INTEREST) {
            live?.setLayoutProperty(layer.id, 'visibility', 'none');
          }
        }
      });
      live.on('load', () => {
        started = true;
        clearTimeout(timer);
      });
    }, fail);
    return end;
  }, [token, style]);

  useLayoutEffect(() => {
    map.current?.jumpTo(camera(view));
  }, [view]);
  useLayoutEffect(() => {
    map.current?.resize();
  }, [size]);

  return <div ref={canvas} data-mapbox-map="" className="!absolute inset-0" />;
}
