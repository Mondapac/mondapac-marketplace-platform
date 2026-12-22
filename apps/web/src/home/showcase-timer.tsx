'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { endDateOf, tickMs, timeLeftOf, type TimeLeft } from './showcase-time.ts';

/**
 * The time left of a special, from its real end (`endsAt`, an ISO instant). It draws only in the
 * browser (the buyer's clock and time zone), so the page never flashes a wrong time; before it
 * does, the `<time>` element holds the end. The ticking text is hidden from a screen reader, which
 * reads a text that changes once a minute instead of every second. When the end passes the timer
 * leaves and the page asks for fresh prices (a special price is never kept past its end).
 */
export function ShowcaseTimer({ endsAt }: { readonly endsAt: string }) {
  const t = useTranslations('home');
  const locale = useLocale();
  const router = useRouter();
  const end = Date.parse(endsAt);
  const [now, setNow] = useState<number | null>(null);
  const left: TimeLeft | null = now === null ? null : timeLeftOf(end, now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refreshed = false;
    const run = () => {
      const current = Date.now();
      const state = timeLeftOf(end, current);
      setNow(current);
      if (state.mode === 'ended') {
        if (!refreshed) {
          refreshed = true;
          router.refresh();
        }
        return;
      }
      const wait = tickMs(state) ?? 60_000;
      timer = setTimeout(run, wait - (Date.now() % wait) + 5);
    };
    run();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [end, router]);
  // The text a screen reader gets: set once a minute at most, never every second.
  const text = left === null || left.mode === 'ended' ? '' : label(left);
  const spoken =
    left === null || left.mode === 'ended'
      ? ''
      : left.mode === 'minutes'
        ? t('left-under-hour')
        : text;
  function label(state: TimeLeft): string {
    if (state.mode === 'date') return t('ends-on', { date: endDateOf(end, locale) });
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
