'use client';

import { useTranslations } from 'next-intl';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DeliveryLocatorSource } from '../storefront/types.ts';
import type { DeliveryMapProps, MapboxMapProps } from './mapbox-map.tsx';

/** The chunk is gone (a tab open during a release) or did not load: the same as a map that cannot start. */
function ChunkGone({ onFail }: { readonly onFail: () => void }) {
  useEffect(onFail, [onFail]);
  return null;
}

/**
 * The Mapbox map and its stylesheet: their own chunk, fetched only when the modal opens (the
 * modal renders only on the client, after it is opened).
 */
const MapboxMap = lazy(() =>
  import('./mapbox-map.tsx').then(
    (m) => ({ default: m.MapboxMap }),
    // Else the error page would replace the page and the typed address.
    () => ({ default: (props: MapboxMapProps) => <ChunkGone onFail={props.onFail} /> }),
  ),
);

/**
 * The map beside a modal's controls (MAPBOX_MAP_TOKEN, ADR-0048). A modal whose source has no map
 * leaves it out. While the map loads, and when it cannot start, a line of text says so; there is
 * never a drawing that could pass for a map.
 */
export function DeliveryMap({
  map,
  children,
  onFailed,
  ...props
}: Omit<DeliveryMapProps, 'onFail'> & {
  readonly map: NonNullable<DeliveryLocatorSource['map']>;
  /** The close button over the map on narrow screens. */
  readonly children?: ReactNode;
  /** The map could not start: the modal's own words must not speak of it any more. */
  readonly onFailed?: () => void;
}) {
  const t = useTranslations('deliver');
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLParagraphElement>(null);
  /** The focus was on the pin or a zoom button, which go away with the map. */
  const heldFocus = useRef(false);
  const latest = useRef(onFailed);
  useEffect(() => {
    latest.current = onFailed;
  });
  const fail = useCallback(() => {
    heldFocus.current =
      box.current?.querySelector('.lmreal')?.contains(document.activeElement) ?? false;
    setFailed(true);
    latest.current?.();
  }, []);
  useEffect(() => {
    if (failed && heldFocus.current) note.current?.focus({ preventScroll: true });
  }, [failed]);

  // One box through loading, map and failure, so the close button inside it stays the same element
  // and keeps the keyboard focus it has on a phone.
  return (
    <div className={failed ? 'lmmap off' : 'lmmap'} ref={box}>
      {children}
      {failed ? (
        <p className="lmload" role="status" tabIndex={-1} ref={note}>
          {t('map-failed')}
        </p>
      ) : (
        <Suspense
          fallback={
            <p className="lmload" role="status">
              {t('map-loading')}
            </p>
          }
        >
          <MapboxMap {...props} token={map.token} style={map.style} onFail={fail} />
        </Suspense>
      )}
    </div>
  );
}
