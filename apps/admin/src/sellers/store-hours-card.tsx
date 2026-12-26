'use client';

import { Badge, Banner, Button, Card, DataList } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { dateFormat, listText } from '../shared/intl.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { PAUSE_REASONS, type OpenPeriod, type SellerStoreHours } from './store-hours-types.ts';

const DAY_MINUTES = 24 * 60;
/** A Monday: the seven dates after it give the panel language its names of the weekdays. */
const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** The special days shown before "Show all". */
const FIRST_DAYS = 5;

/** Local dates and times of the store, written without a zone shift. */
function useHoursWords() {
  const t = useTranslations('sellers.store-hours');
  const locale = useLocale();
  const format = (options: Intl.DateTimeFormatOptions) =>
    dateFormat(locale, { ...options, timeZone: 'UTC' });
  const at = (date: string) => new Date(`${date}T00:00:00Z`);
  const clock = (minute: number) =>
    format({ hour: 'numeric', minute: '2-digit' }).format(MONDAY + (minute % DAY_MINUTES) * 60_000);
  const period = ({ startMinute, lengthMinutes }: OpenPeriod): string => {
    const start = clock(startMinute);
    if (lengthMinutes === DAY_MINUTES) {
      return startMinute === 0 ? t('all-day') : t('day-long', { start });
    }
    const end = startMinute + lengthMinutes;
    return t(end > DAY_MINUTES ? 'next-day' : 'same-day', { start, end: clock(end) });
  };
  const day: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  return {
    t,
    locale,
    weekday: (iso: number) => format({ weekday: 'long' }).format(MONDAY + (iso - 1) * DAY_MS),
    periods: (all: readonly OpenPeriod[]) =>
      // A line breaks between two periods, never inside one.
      all.length === 0
        ? t('closed')
        : listText(
            all.map((one) => period(one).replace(/\s/gu, '\u00a0')),
            locale,
          ),
    date: (date: string) => format({ weekday: 'short', ...day }).format(at(date)),
    range: (first: string, last: string) => format(day).formatRange(at(first), at(last)),
    /** "17 h 20 min": time on the clock, not days, so that totals compare at a glance. */
    duration: (minutes: number) => {
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      if (hours === 0) return t('duration.minutes', { minutes: rest });
      return rest === 0
        ? t('duration.hours', { hours })
        : t('duration.both', { hours, minutes: rest });
    },
  };
}

type Words = ReturnType<typeof useHoursWords>;

function StatusNow({ hours, words }: { readonly hours: SellerStoreHours; readonly words: Words }) {
  const { t, locale, range } = words;
  const { status, openNow, shortStatus, closedDays, changesAt, zone } = hours;
  const until = (instant: string | null) =>
    instant === null ? null : t('until', { when: shortInstantInZone(instant, locale, zone) });
  const reason = PAUSE_REASONS.find((one) => one === shortStatus?.reason) ?? 'other';
  // The order the store's own panel and the site follow: closed for days, paused, hours, busy.
  const [tone, word, detail] =
    status === 'closed'
      ? ([
          'critical',
          t('status.closed-days'),
          closedDays === null ? null : range(closedDays.firstDate, closedDays.lastDate),
        ] as const)
      : status === 'paused'
        ? ([
            'critical',
            t('status.paused'),
            shortStatus === null
              ? null
              : `${until(shortStatus.until)}. ${t('reason', { reason: t(`reasons.${reason}`) })}`,
          ] as const)
        : !openNow
          ? (['neutral', t('status.closed'), until(changesAt)] as const)
          : status === 'busy'
            ? ([
                'attention',
                t('status.busy', { minutes: shortStatus?.extraMinutes ?? 0 }),
                until(shortStatus?.until ?? null),
              ] as const)
            : (['success', t('status.open'), until(changesAt)] as const);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge tone={tone}>{word}</Badge>
      {detail === null ? null : <span>{detail}</span>}
    </span>
  );
}

/**
 * "Opening hours" on the admin seller page (Selling & delivery tab; ADR-0064, seller panel upgrade PR
 * 1.7): the store's status now, how much it was paused in the last 30 days, its week and the special
 * days ahead. Read only: the store sets them in its own panel. Every time is on the store's clock.
 * `hours` is null when they could not be read.
 */
export function StoreHoursCard({ hours }: { readonly hours: SellerStoreHours | null }) {
  const words = useHoursWords();
  const { t, weekday, periods, date, range, duration } = words;
  const [all, setAll] = useState(false);
  if (hours === null) {
    return (
      <Card title={t('title')}>
        <p className="text-sm text-fg-muted">{t('unreadable')}</p>
      </Card>
    );
  }
  const { closedDays, specialDays, pauses } = hours;
  const week = hours.week ?? hours.marketWeek;
  const shownDays = all ? specialDays : specialDays.slice(0, FIRST_DAYS);
  const rows = [
    { label: t('row.now'), value: <StatusNow hours={hours} words={words} /> },
    ...(closedDays === null || hours.status === 'closed'
      ? []
      : [{ label: t('row.planned'), value: range(closedDays.firstDate, closedDays.lastDate) }]),
    ...(closedDays === null || closedDays.message === null
      ? []
      : [{ label: t('row.message'), value: closedDays.message }]),
    {
      label: t('row.pauses'),
      value:
        pauses.count === 0 ? (
          t('pauses.none')
        ) : (
          <div className="flex flex-col gap-1">
            <span>
              {t(pauses.more ? 'pauses.more' : 'pauses.total', {
                count: pauses.count,
                time: duration(pauses.minutes),
              })}
            </span>
            <span className="text-sm text-fg-muted">
              {t('pauses.open', { time: duration(pauses.openMinutes) })}
            </span>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
              {pauses.reasons.map((one) => (
                <li key={one.reason}>
                  {t('pauses.reason', {
                    reason: t(
                      `reasons.${PAUSE_REASONS.find((known) => known === one.reason) ?? 'other'}`,
                    ),
                    count: one.count,
                    time: duration(one.minutes),
                  })}
                </li>
              ))}
            </ul>
          </div>
        ),
    },
  ];
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        {hours.enabled ? null : <Banner tone="info">{t('off')}</Banner>}
        <DataList missing="-" rows={rows} />
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-semibold text-ink">{t('week')}</h3>
          {hours.week === null ? (
            <p className="m-0 text-sm text-fg-muted">{t('market-week')}</p>
          ) : null}
          <DataList
            missing="-"
            rows={WEEKDAYS.map((day) => ({
              label: weekday(day),
              value: periods(week.filter(({ startDay }) => startDay === day)),
            }))}
          />
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-semibold text-ink">{t('special')}</h3>
          {specialDays.length === 0 ? (
            <p className="m-0 text-sm text-fg-muted">{t('no-special')}</p>
          ) : (
            <DataList
              missing="-"
              rows={shownDays.map((day) => ({
                label: date(day.date),
                value:
                  day.label === null
                    ? periods(day.periods)
                    : t('labelled', { hours: periods(day.periods), label: day.label }),
              }))}
            />
          )}
          {all || specialDays.length <= FIRST_DAYS ? null : (
            <div>
              <Button variant="secondary" size="sm" onClick={() => setAll(true)}>
                {t('show-all', { count: specialDays.length })}
              </Button>
            </div>
          )}
        </section>
        <p className="m-0 text-sm text-fg-muted">{t('zone', { zone: hours.zone })}</p>
      </div>
    </Card>
  );
}
