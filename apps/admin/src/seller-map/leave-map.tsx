'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { forgetPostcode } from '../sellers/seller-map-filters.ts';
import { SELLER_MAP_HREF } from './place.ts';

/** The Sellers list takes a kept postcode itself. */
const TAKER = '/sellers';

/**
 * Drops a postcode the map handed to a Sellers list that never opened: on every other page, signed in
 * or not, and on the map itself when it opens or comes back from the browser's memory.
 */
export function ForgetKeptPostcode() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname === TAKER) return undefined;
    forgetPostcode();
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) forgetPostcode();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [pathname]);
  return null;
}

/**
 * True on the seller map: its document may reach Mapbox (the CSP belongs to the document), so
 * whatever opens another page from there loads that page in full.
 */
export const onSellerMap = (): boolean => window.location.pathname === SELLER_MAP_HREF;
