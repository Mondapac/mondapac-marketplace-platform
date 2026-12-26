'use client';

import { Badge } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { dateFormat, listText } from '../../shared/intl.ts';
import { inSlotNow, type ShowcaseRecurrence } from './showcase-recurrence.ts';

const minutesOf = (time: string): number =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** A wall-clock `HH:MM` in the same hour style as the window's dates (the panel's locale). */
function clockOf(time: string, locale: string): string {
  const minutes = minutesOf(time);
  return dateFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2026, 0, 1, Math.floor(minutes / 60), minutes % 60)));
}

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
  const locale = useLocale();
  // Worked out after the page loads (the server's clock is not the browser's), then each minute.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (recurrence === null) return null;
  const days = listText(
    recurrence.days.map((day) => t(`weekdays-short.${day}`)),
    locale,
  );
  const preset = t(`presets.${recurrence.preset}`);
  const from = clockOf(recurrence.from, locale);
  const to = clockOf(recurrence.to === '24:00' ? '00:00' : recurrence.to, locale);
  const hours =
    recurrence.from === '00:00' && recurrence.to === '24:00'
      ? t('all-day')
      : recurrence.to === '24:00'
        ? t('hours-to-end', { from })
        : minutesOf(recurrence.to) < minutesOf(recurrence.from)
          ? t('hours-next-day', { from, to })
          : t('hours', { from, to });
  const between = live && now !== null && !inSlotNow(recurrence, now, zone);
  return (
    <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-fg">
      <span>{t('summary', { preset, days, hours })}</span>
      {between ? <Badge tone="neutral">{t('between-slots')}</Badge> : null}
    </p>
  );
}
