'use client';

import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { MAP_FILTERS_PATH, type MapFilterOptions } from './seller-map-filters.ts';

/**
 * The seller map filters this admin may use, read once. Null when the admin does not hold the map's
 * keys (`allowed`), the Market has no map, or the read failed: the filters are then not offered.
 */
export function useMapFilters(allowed: boolean): MapFilterOptions | null {
  const [options, setOptions] = useState<MapFilterOptions | null>(null);
  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    void callApi<MapFilterOptions>('GET', MAP_FILTERS_PATH).then((result) => {
      if (current && result.ok) setOptions(result.body);
    });
    return () => {
      current = false;
    };
  }, [allowed]);
  return options;
}
