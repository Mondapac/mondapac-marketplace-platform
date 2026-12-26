import { dateFormat, listFormat, relativeTimeFormat } from '@mondapac/ui/format';
import { useLocale, useTimeZone } from 'next-intl';
import { useMemo } from 'react';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const UNITS: readonly (readonly [
  below: number,
  unit: Intl.RelativeTimeFormatUnit,
  size: number,
])[] = [
  [MINUTE, 'second', 1],
  [HOUR, 'minute', MINUTE],
  [DAY, 'hour', HOUR],
  [7 * DAY, 'day', DAY],
  [(DAY * 365) / 12, 'week', 7 * DAY],
  [365 * DAY, 'month', (DAY * 365) / 12],
  [Infinity, 'year', 365 * DAY],
];

/**
 * Dates, lists and "3 hours ago" by the panels' rules, in the page's language and time zone. It
 * takes the place of next-intl's `useFormatter`, which follows each language's own marks and digits.
 */
export function usePanelFormat() {
  const locale = useLocale();
  const timeZone = useTimeZone();
  return useMemo(
    () => ({
      dateTime: (value: Date | number, options: Intl.DateTimeFormatOptions): string =>
        dateFormat(locale, { ...(timeZone === undefined ? {} : { timeZone }), ...options }).format(
          value,
        ),
      relativeTime: (value: Date, now: Date | number): string => {
        const seconds = (value.getTime() - new Date(now).getTime()) / 1000;
        const [, unit, size] = UNITS.find(([below]) => Math.abs(seconds) < below) ?? UNITS.at(-1)!;
        return relativeTimeFormat(locale, {
          numeric: unit === 'second' ? 'auto' : 'always',
        }).format(Math.round(seconds / size), unit);
      },
      list: (items: readonly string[], options: Intl.ListFormatOptions): string =>
        listFormat(locale, options).format(items),
    }),
    [locale, timeZone],
  );
}
