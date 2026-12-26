'use client';

import { Badge, Banner, Button, EmptyState } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { todayIn } from '../../sales/date-presets.ts';
import { startOfDay } from '../../sales/day-start.ts';
import { shortInstantInZone } from '../../shared/format.ts';
import { dateFormat } from '../../shared/intl.ts';
import { PopupAttentionBadges, PopupStatusBadge } from './popup-labels.tsx';
import { usePopupRowTexts } from './popup-row-texts.ts';
import {
  POPUPS_CALENDAR_PATH,
  popupPath,
  type PopupCalendar,
  type PopupOverlap,
  type PopupRow,
  type PopupStatus,
} from './popup-types.ts';

// The Calendar of the popups (popup upgrade PR 3.6): 14 days on the Market's clock, a bar per
// popup, and in words where two popups meet and which comes first. A phone gets the days on which
// something starts or ends, and one day that names what runs. Nothing is changed here.

export const CALENDAR_DAYS = 14;
/** The first span opens a little before today, so what just ended is still in sight. */
const DAYS_BEFORE = 3;
const DAY_MS = 86_400_000;

const BAR: Readonly<Record<PopupStatus, string>> = {
  live: 'bg-accent',
  scheduled: 'border border-accent bg-info-bg',
  pending: 'border border-dashed border-attention-border bg-attention-bg',
  draft: 'border border-dashed border-attention-border bg-attention-bg',
  paused: 'border border-fg-muted bg-surface',
  ended: 'border border-fg-muted bg-surface',
  archived: 'border border-fg-muted bg-surface',
};

const dayAfter = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

interface Loaded {
  readonly key: string;
  readonly answer: PopupCalendar | null;
}

/** What happens on one day, for the phone list. */
interface DayEntry {
  readonly day: string;
  readonly running: readonly PopupRow[];
  readonly starts: readonly PopupRow[];
  readonly ends: readonly PopupRow[];
  readonly overlaps: readonly PopupOverlap[];
}

/**
 * The days on which something starts, ends or begins to overlap. Today, or the first day of a span
 * without today, also names what runs through it, so every popup of the span is on some day.
 */
function dayEntries(calendar: PopupCalendar, days: readonly string[], today: string, zone: string) {
  const dayOf = (instant: string | number) => todayIn(zone, new Date(instant)) ?? '';
  // The end is the first moment it is not shown: midnight belongs to the day before.
  const lastDayOf = (endsAt: string) => dayOf(Date.parse(endsAt) - 1);
  const firstDay = days[0] ?? today;
  const runningDay = days.includes(today) ? today : firstDay;
  const runs = (popup: PopupRow) =>
    (runningDay === today && popup.status === 'live') ||
    (dayOf(popup.startsAt) < runningDay && lastDayOf(popup.endsAt) > runningDay);
  /** An overlap that began earlier is said where the running popups are, or on the first day. */
  const overlapDay = (overlap: PopupOverlap) => {
    const start = dayOf(overlap.startsAt);
    if (start < runningDay && lastDayOf(overlap.endsAt) >= runningDay) return runningDay;
    return start < firstDay ? firstDay : start;
  };
  return days.flatMap((day): DayEntry[] => {
    const entry: DayEntry = {
      day,
      running: day === runningDay ? calendar.popups.filter(runs) : [],
      starts: calendar.popups.filter((popup) => dayOf(popup.startsAt) === day),
      ends: calendar.popups.filter((popup) => lastDayOf(popup.endsAt) === day),
      overlaps: calendar.overlaps.filter((overlap) => overlapDay(overlap) === day),
    };
    const quiet =
      entry.running.length + entry.starts.length + entry.ends.length + entry.overlaps.length === 0;
    return quiet && day !== today ? [] : [entry];
  });
}

export function PopupsCalendar({ zone }: { readonly zone: string }) {
  const t = useTranslations('content.popups.calendar');
  const locale = useLocale();
  const texts = usePopupRowTexts(zone);
  const today = todayIn(zone, new Date()) ?? new Date().toISOString().slice(0, 10);
  const [first, setFirst] = useState(() => dayAfter(today, -DAYS_BEFORE));
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const days = useMemo(
    () => Array.from({ length: CALENDAR_DAYS }, (_, n) => dayAfter(first, n)),
    [first],
  );
  const from = startOfDay(first, zone) ?? `${first}T00:00:00.000Z`;
  const to =
    startOfDay(first, zone, CALENDAR_DAYS) ?? `${dayAfter(first, CALENDAR_DAYS)}T00:00:00.000Z`;
  const key = `${from}|${to}|${attempt}`;
  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ from, to });
    void callApi<PopupCalendar>('GET', `${POPUPS_CALENDAR_PATH}?${query}`).then((result) => {
      if (current) setLoaded({ key, answer: result.ok ? result.body : null });
    });
    return () => {
      current = false;
    };
  }, [from, to, key]);
  const loading = loaded?.key !== key;
  const calendar = loading ? null : loaded.answer;

  const write = (day: string, options: Intl.DateTimeFormatOptions) =>
    dateFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const short = (day: string) => write(day, { day: 'numeric', month: 'short' });
  const zonedDay = (instant: number) => short(todayIn(zone, new Date(instant)) ?? first);
  const span = t('span', { from: short(first), to: short(dayAfter(first, CALENDAR_DAYS - 1)) });

  const start = Date.parse(from);
  const length = Date.parse(to) - start;
  const bar = (popup: PopupRow) => {
    const left = Math.max(0, (Date.parse(popup.startsAt) - start) / length);
    const right = Math.min(1, (Date.parse(popup.endsAt) - start) / length);
    return {
      insetInlineStart: `${left * 100}%`,
      width: `${Math.max(0.6, (right - left) * 100)}%`,
    };
  };
  const windowOf = (popup: PopupRow) =>
    t(popup.noEnd === true ? 'window-no-end' : 'window', {
      from: shortInstantInZone(popup.startsAt, locale, zone),
      to: shortInstantInZone(popup.endsAt, locale, zone),
    });
  const overlapText = (overlap: PopupOverlap) => {
    const range = [
      zonedDay(Date.parse(overlap.startsAt)),
      zonedDay(Date.parse(overlap.endsAt) - 1),
    ];
    return t('overlap', {
      pages: texts.pages(overlap.pages),
      dates:
        overlap.noEnd === true
          ? t('from-on', { from: range[0]! })
          : range[0] === range[1]
            ? range[0]!
            : t('span', { from: range[0]!, to: range[1]! }),
      first: overlap.first.internalName,
      second: overlap.second.internalName,
    });
  };
  const link = (popup: Pick<PopupRow, 'id' | 'internalName'>) => (
    <a
      href={popupPath(popup.id)}
      className="font-medium wrap-anywhere text-link underline-offset-2 hover:underline"
    >
      <bdi>{popup.internalName}</bdi>
    </a>
  );

  return (
    <section
      aria-label={t('title')}
      aria-busy={loading}
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        {/* Time runs from left to right in every language, as in the charts: so do these. */}
        <div dir="ltr" className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            aria-label={t('previous')}
            onClick={() => setFirst(dayAfter(first, -CALENDAR_DAYS))}
          >
            <span aria-hidden="true">‹</span>
          </Button>
          <h2 aria-live="polite" className="m-0 min-w-36 text-center text-base font-semibold">
            <bdi>{span}</bdi>
          </h2>
          <Button
            variant="secondary"
            aria-label={t('next')}
            onClick={() => setFirst(dayAfter(first, CALENDAR_DAYS))}
          >
            <span aria-hidden="true">›</span>
          </Button>
        </div>
        {days.includes(today) ? null : (
          <Button variant="secondary" onClick={() => setFirst(dayAfter(today, -DAYS_BEFORE))}>
            {t('today')}
          </Button>
        )}
      </div>

      {loading ? (
        <p role="status" className="m-0 text-sm text-fg-muted">
          {t('loading')}
        </p>
      ) : calendar === null ? (
        <Banner tone="critical">
          <span className="flex flex-wrap items-center gap-3">
            {t('unavailable')}
            <Button variant="secondary" onClick={() => setAttempt(attempt + 1)}>
              {t('retry')}
            </Button>
          </span>
        </Banner>
      ) : (
        <>
          {calendar.popups.length === 0 ? (
            <EmptyState icon="columns" title={t('empty')} />
          ) : (
            <div className="hidden flex-col gap-3 md:flex">
              <div className="ms-66 text-xs text-fg-muted" aria-hidden="true">
                <div dir="ltr" className="relative h-9">
                  {days.map((day, n) => (
                    <span
                      key={day}
                      className={`absolute top-0 flex h-full flex-col items-center justify-center ${
                        day === today ? 'rounded bg-muted font-semibold text-fg' : ''
                      }`}
                      style={{
                        insetInlineStart: `${(n / CALENDAR_DAYS) * 100}%`,
                        width: `${100 / CALENDAR_DAYS}%`,
                      }}
                    >
                      <span>{write(day, { weekday: 'short' })}</span>
                      <span>{write(day, { day: 'numeric' })}</span>
                    </span>
                  ))}
                </div>
              </div>
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {calendar.popups.map((popup) => (
                  <li key={popup.id} className="flex items-center gap-2">
                    <span className="flex w-64 shrink-0 flex-col items-start gap-1 text-sm">
                      {link(popup)}
                      <span className="flex flex-wrap items-center gap-1">
                        <PopupStatusBadge status={popup.status} />
                        <PopupAttentionBadges reasons={texts.attention(popup)} />
                      </span>
                      <span className="text-xs wrap-anywhere text-fg-muted">
                        {popup.where === null ? null : texts.pages(popup.where)}
                      </span>
                    </span>
                    <span dir="ltr" className="relative h-5 flex-1 rounded bg-muted">
                      <span
                        title={windowOf(popup)}
                        className={`absolute top-0 h-5 rounded ${BAR[popup.status]}`}
                        style={bar(popup)}
                      />
                      <span className="sr-only">{windowOf(popup)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {calendar.overlaps.length === 0 ? null : (
                <ul className="m-0 flex list-none flex-col gap-1 border-t border-line p-0 pt-3 text-sm">
                  {calendar.overlaps.map((overlap) => (
                    <li key={`${overlap.first.id}|${overlap.second.id}`}>{overlapText(overlap)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {calendar.popups.length === 0 ? null : (
            <ul className="m-0 flex list-none flex-col gap-4 p-0 md:hidden">
              {dayEntries(calendar, days, today, zone).map((entry) => {
                const date = write(entry.day, { weekday: 'short', day: 'numeric', month: 'short' });
                return (
                  <li key={entry.day} className="flex flex-col gap-2">
                    <h3 className="m-0 text-sm font-semibold">
                      {entry.day === today ? t('today-is', { date }) : date}
                    </h3>
                    <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
                      {entry.running.map((popup) => (
                        <li
                          key={`running-${popup.id}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <PopupStatusBadge status={popup.status} />
                          {link(popup)}
                          <PopupAttentionBadges reasons={texts.attention(popup)} />
                        </li>
                      ))}
                      {(['starts', 'ends'] as const).flatMap((change) =>
                        entry[change].map((popup) => (
                          <li
                            key={`${change}-${popup.id}`}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <Badge tone="neutral">{t(change)}</Badge>
                            {link(popup)}
                            {popup.status === 'live' ? null : (
                              <PopupStatusBadge status={popup.status} />
                            )}
                          </li>
                        )),
                      )}
                      {entry.overlaps.map((overlap) => (
                        <li
                          key={`${overlap.first.id}|${overlap.second.id}`}
                          className="text-fg-secondary"
                        >
                          {overlapText(overlap)}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
          {calendar.moreOverlaps ? (
            <p className="m-0 text-sm text-fg-muted">{t('more-overlaps')}</p>
          ) : null}
          {calendar.complete ? null : (
            <p className="m-0 text-sm text-attention-fg">{t('incomplete')}</p>
          )}
        </>
      )}
    </section>
  );
}
