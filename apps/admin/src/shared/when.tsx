'use client';

import { useLocale } from 'next-intl';
import { dayAndTime } from './format.ts';
import { usePanelZone } from './panel-zone.tsx';

/** A date over its time, so a narrow column never breaks inside either. */
export function When({
  iso,
  missing,
  zone,
}: {
  readonly iso: string | null;
  readonly missing: string;
  /** Reads the instant on this IANA zone's clock; without it the panel's zone, named. */
  readonly zone?: string;
}) {
  const locale = useLocale();
  const panelZone = usePanelZone();
  if (iso === null) return <span className="text-fg-muted">{missing}</span>;
  const text = dayAndTime(iso, locale, zone ?? panelZone ?? 'UTC', zone === undefined);
  if (text === null) return <span className="whitespace-nowrap">-</span>;
  return (
    <span className="block">
      <span className="block whitespace-nowrap">{text.day}</span>
      <span className="block whitespace-nowrap text-xs text-fg-muted">{text.time}</span>
    </span>
  );
}
