'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { forgetPostcode } from '../sellers/seller-map-filters.ts';
import { SELLER_MAP_HREF } from './place.ts';

/** The Sellers list takes a kept postcode itself; the map page is where it is kept. */
const KEEPERS: readonly string[] = [SELLER_MAP_HREF, '/sellers'];

/** Drops a postcode the map handed to a Sellers list that never opened, on any other page. */
export function ForgetKeptPostcode() {
  const pathname = usePathname();
  useEffect(() => {
    if (!KEEPERS.includes(pathname)) forgetPostcode();
  }, [pathname]);
  return null;
}

/**
 * True on the seller map: its document may reach Mapbox (the CSP belongs to the document), so
 * whatever opens another page from there loads that page in full.
 */
export const onSellerMap = (): boolean => window.location.pathname === SELLER_MAP_HREF;
