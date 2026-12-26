'use client';

import { useLocale } from 'next-intl';
import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { formatInstant, formatInstantInZone, shortInstant, shortInstantInZone } from './format.ts';

const PanelZone = createContext<string | null>(null);

/** Gives the pages of the shell the zone their times read in: the admin's own, else the Market's. */
export function PanelZoneProvider({
  zone,
  children,
}: {
  readonly zone: string;
  readonly children: ReactNode;
}) {
  return <PanelZone.Provider value={zone}>{children}</PanelZone.Provider>;
}

/** The zone of the shell's pages; null outside the shell, where times read in UTC. */
export const usePanelZone = (): string | null => useContext(PanelZone);

/**
 * Formats an instant on the clock of the admin's zone, labelled with the zone ("25 Dec 2026,
 * 7:52 pm AEST"). Outside the shell there is no zone and it reads in UTC, labelled so.
 */
export function useInstant(): (iso: string | null) => string {
  const locale = useLocale();
  const zone = useContext(PanelZone);
  return useCallback(
    (iso) => (zone === null ? formatInstant(iso, locale) : formatInstantInZone(iso, locale, zone)),
    [locale, zone],
  );
}

/** The compact form for a narrow place, in the same zone ("25 Dec, 7:52 pm"; "9:52 am UTC" in UTC). */
export function useShortInstant(): (iso: string | null) => string {
  const locale = useLocale();
  const zone = useContext(PanelZone);
  return useCallback(
    (iso) =>
      zone === null
        ? `${shortInstant(iso, locale)} UTC`
        : shortInstantInZone(iso, locale, zone, true),
    [locale, zone],
  );
}
