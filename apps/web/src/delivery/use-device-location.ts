'use client';

import { useEffect, useRef, useState } from 'react';
import type { GeoPoint } from '../storefront/types.ts';

export type Locating = 'idle' | 'busy' | 'blocked' | 'failed';

/**
 * The device location, asked only when `locate` is called (a tap on "Use my current location").
 * An answer that comes once the map is closed (`open` false, or gone), or after `reset` (the buyer
 * chose something else meanwhile), is dropped.
 */
export function useDeviceLocation(open: boolean, onPoint: (point: GeoPoint) => void) {
  const [locating, setLocating] = useState<Locating>('idle');
  const openNow = useRef(open);
  const found = useRef(onPoint);
  const ticket = useRef(0);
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
    const mine = ++ticket.current;
    const dropped = () => !openNow.current || mine !== ticket.current;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (dropped()) return;
        setLocating('idle');
        found.current({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      (error) => {
        if (dropped()) return;
        setLocating(error.code === error.PERMISSION_DENIED ? 'blocked' : 'failed');
      },
      { timeout: 15000, maximumAge: 60000 },
    );
  };
  const reset = () => {
    ticket.current++;
    setLocating('idle');
  };
  return { locating, locate, reset };
}
