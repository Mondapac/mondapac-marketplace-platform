'use client';

import { useLocale } from 'next-intl';
import { instantInZone } from './format.ts';
import { useInstant } from './panel-zone.tsx';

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
  const instant = useInstant();
  if (iso === null) return <span className="text-fg-muted">{missing}</span>;
  const text = zone === undefined ? instant(iso) : instantInZone(iso, locale, zone);
  const split = text.lastIndexOf(', ');
  if (split < 0) return <span className="whitespace-nowrap">{text}</span>;
  return (
    <span className="block">
      <span className="block whitespace-nowrap">{text.slice(0, split)}</span>
      <span className="block whitespace-nowrap text-xs text-fg-muted">{text.slice(split + 2)}</span>
    </span>
  );
}
