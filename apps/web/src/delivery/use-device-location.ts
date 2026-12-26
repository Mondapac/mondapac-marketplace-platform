'use client';

import { useEffect, useRef, useState } from 'react';
import type { GeoPoint } from '../storefront/types.ts';

export type Locating = 'idle' | 'busy' | 'blocked' | 'failed';

/**
 * The device location, asked only when `locate` is called (a tap on "Use my current location").
 * An answer that comes once the map is closed (`open` false, or gone) is dropped.
 */
export function useDeviceLocation(open: boolean, onPoint: (point: GeoPoint) => void) {
  const [locating, setLocating] = useState<Locating>('idle');
  const openNow = useRef(open);
  const found = useRef(onPoint);
  useEffect(() => {
    openNow.current = open;
    found.current = onPoint;
  });
  useEffect(
    () => () => {
      openNow.current = false;
    },
    [],
  );
  const locate = () => {
    if (locating === 'busy') return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocating('failed');
      return;
    }
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!openNow.current) return;
        setLocating('idle');
        found.current({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      (error) => {
        if (!openNow.current) return;
        setLocating(error.code === error.PERMISSION_DENIED ? 'blocked' : 'failed');
      },
      { timeout: 15000, maximumAge: 60000 },
    );
  };
  return { locating, locate, reset: () => setLocating('idle') };
}
