'use client';

import { Badge } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { inSlotNow, type ShowcaseRecurrence } from './showcase-recurrence.ts';

const minutesOf = (time: string): number =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * The weekly recurrence of a published showcase in one line ("Repeats Sat, Sun 18:00–22:00"),
 * with a note while a live showcase is between its slots (buyers do not see it right now).
 */
export function RecurrenceSummary({
  recurrence,
  live,
  zone,
}: {
  readonly recurrence: ShowcaseRecurrence | null;
  readonly live: boolean;
  readonly zone: string;
}) {
  const t = useTranslations('content.showcases.recurrence');
  // Worked out after the page loads (the server's clock is not the browser's), then each minute.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (recurrence === null) return null;
  const days = recurrence.days.map((day) => t(`weekdays-short.${day}`)).join(', ');
  const preset = t(`presets.${recurrence.preset}`);
  const hours =
    recurrence.from === '00:00' && recurrence.to === '24:00'
      ? t('all-day')
      : recurrence.to === '24:00'
        ? t('hours-to-end', { from: recurrence.from })
        : minutesOf(recurrence.to) < minutesOf(recurrence.from)
          ? t('hours-next-day', { from: recurrence.from, to: recurrence.to })
          : t('hours', { from: recurrence.from, to: recurrence.to });
  const between = live && now !== null && !inSlotNow(recurrence, now, zone);
  return (
    <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-fg">
      <span>{t('summary', { preset, days, hours })}</span>
      {between ? <Badge tone="neutral">{t('between-slots')}</Badge> : null}
    </p>
  );
}
