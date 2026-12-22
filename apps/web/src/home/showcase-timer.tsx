'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { endDateOf, nextChangeIn, timeLeftOf, type TimeLeft } from './showcase-time.ts';

/**
 * The time left of a special, from its real end (`endsAt`, an ISO instant). It draws only in the
 * browser, so the page never flashes a wrong time; before it does, the `<time>` element holds the
 * end. It counts on the server's clock (`serverNow`, taken once when the page loads, so a wrong
 * device clock does not matter) and writes the end date in the Market's time zone when it is known. The ticking text is hidden from a screen reader, which
 * reads a text that changes once a minute instead of every second. When the end passes the timer
 * leaves and the page asks for fresh prices (a special price is never kept past its end).
 */
export function ShowcaseTimer({
  endsAt,
  serverNow,
  timeZone,
}: {
  readonly endsAt: string;
  readonly serverNow?: number | undefined;
  readonly timeZone?: string | undefined;
}) {
  const t = useTranslations('home');
  const locale = useLocale();
  const router = useRouter();
  const end = Date.parse(endsAt);
  const [now, setNow] = useState<number | null>(null);
  const left: TimeLeft | null = now === null ? null : timeLeftOf(end, now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refreshed = false;
    // The gap between the server's clock and this device's, fixed once at the start.
    const skew = serverNow === undefined ? 0 : serverNow - Date.now();
    const run = () => {
      const current = Date.now() + skew;
      const state = timeLeftOf(end, current);
      setNow(current);
      if (state.mode === 'ended') {
        if (!refreshed) {
          refreshed = true;
          router.refresh();
        }
        return;
      }
      timer = setTimeout(run, nextChangeIn(state, end - current) ?? 60_000);
    };
    run();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [end, router, serverNow]);
  // The text a screen reader gets: set once a minute at most, never every second.
  const text = left === null || left.mode === 'ended' ? '' : label(left);
  const spoken =
    left === null || left.mode === 'ended'
      ? ''
      : left.mode === 'minutes'
        ? t('left-under-hour')
        : text;
  function label(state: TimeLeft): string {
    if (state.mode === 'date') return t('ends-on', { date: endDateOf(end, locale, timeZone) });
    if (state.mode === 'hours') {
      return t('left-hours', { hours: state.hours, minutes: state.minutes });
    }
    if (state.mode === 'minutes') {
      return t('left-minutes', { minutes: state.minutes, seconds: state.seconds });
    }
    return '';
  }
  return (
    <time className="sc-time num" dateTime={endsAt}>
      {text === '' ? null : (
        <>
          <span aria-hidden="true">{text}</span>
          <span className="sr-only">{spoken}</span>
        </>
      )}
    </time>
  );
}
