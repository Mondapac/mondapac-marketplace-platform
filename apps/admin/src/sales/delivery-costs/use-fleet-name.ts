'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { FLEETS } from './delivery-costs-types.ts';

/** A courier's name; a code this panel does not know yet is shown as it is. */
export function useFleetName(): (code: string) => string {
  const t = useTranslations('delivery-costs.fleet');
  // Stable, so a list built with it is not read again on every render.
  return useCallback(
    (code) => {
      const known = FLEETS.find((fleet) => fleet === code);
      return known === undefined ? code : t(known);
    },
    [t],
  );
}
