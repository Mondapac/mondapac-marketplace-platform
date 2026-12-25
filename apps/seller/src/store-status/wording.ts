import { useLocale, useTranslations } from 'next-intl';
import { localOfInstant } from '../price/zone-time.ts';
import { dateFormat } from '../shared/intl.ts';
import { daysBetween } from '../store-hours/hours.ts';
import { backAt, type StoreStatusNow } from './types.ts';

/** A closing time further away than this is no closing to speak of: the store is always open. */
const DAY_MS = 86_400_000;
/** From this many days ahead a weekday alone could be read as the wrong week. */
const WEEKDAY_DAYS = 6;

export type StatusTone = 'success' | 'attention' | 'critical' | 'neutral';

/** The words of a store's status, and what buyers read (the same texts as the store page). */
export function useStatusWords(zone: string, now: number) {
  const t = useTranslations('store-status');
  const locale = useLocale();
  const part = (options: Intl.DateTimeFormatOptions, at: number) =>
    dateFormat(locale, { ...options, timeZone: zone }).format(at);
  const dayOf = (at: number) => localOfInstant(new Date(at).toISOString(), zone).slice(0, 10);

  const time = (at: number) => part({ hour: 'numeric', minute: '2-digit' }, at);
  const weekday = (at: number) => part({ weekday: 'short' }, at);
  const day = (at: number) => part({ day: 'numeric', month: 'short' }, at);
  /** How many of the store's days lie ahead: 0 is today. */
  const daysAhead = (at: number) => daysBetween(dayOf(now), dayOf(at)) - 1;
  /** "3:40 pm", on another day "Tue 10:00 am", further away "25 Mar 10:00 am". */
  const when = (at: number): string => {
    const ahead = daysAhead(at);
    if (ahead <= 0) return time(at);
    return `${ahead <= WEEKDAY_DAYS ? weekday(at) : day(at)} ${time(at)}`;
  };

  /** The state in one line: a word, and until when. */
  function line(view: StoreStatusNow): {
    readonly tone: StatusTone;
    readonly word: string;
    /** Busy only: the time each new order gets on top. */
    readonly extra?: string;
    readonly detail: string | null;
  } {
    const { status, openNow, shortStatus, openTimes } = view;
    const next = openTimes[0];
    const opens = next === undefined ? null : Date.parse(next.start);
    if (status === 'closed') {
      return {
        tone: 'critical',
        word: t('word.closed'),
        detail: opens === null ? null : t('detail.back', { time: when(opens) }),
      };
    }
    if (status === 'paused' && shortStatus !== null) {
      const back = backAt(openTimes, Date.parse(shortStatus.until));
      return {
        tone: 'critical',
        word: t('word.paused'),
        detail: back === null ? null : t('detail.back', { time: when(back) }),
      };
    }
    if (!openNow) {
      return {
        tone: 'neutral',
        word: t('word.closed'),
        detail: opens === null ? null : t('detail.opens', { time: when(opens) }),
      };
    }
    if (status === 'busy' && shortStatus !== null) {
      return {
        tone: 'attention',
        word: t('word.busy'),
        extra: t('word.extra', { minutes: shortStatus.extraMinutes ?? 0 }),
        detail: t('detail.until', { time: when(Date.parse(shortStatus.until)) }),
      };
    }
    const closes = next === undefined ? null : Date.parse(next.end);
    return {
      tone: 'success',
      word: t('word.open'),
      // A night that closes after midnight is today's still: the time alone.
      detail:
        closes === null || closes - now >= DAY_MS
          ? null
          : t('detail.closes', { time: time(closes) }),
    };
  }

  return { t, time, weekday, when, daysAhead, line };
}

export type StatusWords = ReturnType<typeof useStatusWords>;
