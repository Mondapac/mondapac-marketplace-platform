import { useLocale, useTranslations } from 'next-intl';
import { localDay, zoneLabel } from '../checkout/schedule.ts';
import {
  canOrderAhead,
  fullDay,
  periodWordsOf,
  statusWordsOf,
  weekRows,
  whenOf,
  type OpenPeriod,
  type StoreHours,
} from './store-hours.ts';

// How a store stands now, in one line, and its opening hours. The words say the state; the dot only
// repeats it, so nothing is told by colour alone. The same words as in the seller panel.

/** "10:00 am", "Tue 10:00 am" or "Mar 25 10:00 am", on the store's clock. */
export function useWhen(): (iso: string, zone: string, now: string) => string {
  const t = useTranslations('store-hours');
  const locale = useLocale();
  return (iso, zone, now) => {
    const { day, time } = whenOf(iso, zone, now, locale);
    return day === undefined ? time : t('day-time', { day, time });
  };
}

function useStatusText(): (hours: StoreHours, away: boolean) => string {
  const t = useTranslations('store-hours');
  const locale = useLocale();
  const when = useWhen();
  return (hours, away) => {
    const words = statusWordsOf(hours);
    const { zone, asOf } = hours;
    switch (words.kind) {
      case 'open-until':
        return t('open-until', { time: whenOf(words.at, zone, asOf, locale).time });
      case 'busy':
        return t('busy', { minutes: words.minutes });
      case 'opens':
        return t('opens', { when: when(words.at, zone, asOf) });
      case 'back': {
        if (away) return t('opens', { when: when(words.at, zone, asOf) });
        const { day, time } = whenOf(words.at, zone, asOf, locale);
        return day === undefined ? t('back-at', { time }) : t('back-on', { day, time });
      }
      case 'closed-until': {
        const { time } = whenOf(words.at, zone, asOf, locale);
        const day = fullDay(localDay(zone, new Date(words.at)), locale);
        return t('closed-until', { day, time });
      }
      default:
        return t(words.kind);
    }
  };
}

/**
 * The store's state in one line. `ahead` adds that a paused or closed store still takes orders for
 * later; `message` adds the store's own words while it is closed for days; `away` says "Closed now"
 * for a paused store too, for a place that is not about the store itself.
 */
export function StoreStatus({
  hours,
  ahead = false,
  message = false,
  away = false,
}: {
  readonly hours: StoreHours | undefined;
  readonly ahead?: boolean;
  readonly message?: boolean;
  readonly away?: boolean;
}) {
  const t = useTranslations('store-hours');
  const text = useStatusText();
  if (hours === undefined) return null;
  const own = message && hours.status === 'closed' ? (hours.closedDays?.message ?? null) : null;
  const tone = !hours.openNow ? 'closed' : hours.status === 'busy' ? 'busy' : 'open';
  return (
    <div className="sh-now">
      <p className={`sh-line ${tone}`}>
        <i aria-hidden="true" />
        <span>{text(hours, away)}</span>
      </p>
      {own === null ? null : (
        <p className="sh-own" dir="auto">
          {own}
        </p>
      )}
      {ahead && canOrderAhead(hours) ? <p className="sh-ahead">{t('ahead')}</p> : null}
    </div>
  );
}

/** The Opening hours box of the store page: the week, the special days ahead and a closing. */
export function OpeningHoursBox({ hours }: { readonly hours: StoreHours | undefined }) {
  const t = useTranslations('store-hours');
  const locale = useLocale();
  if (hours === undefined) return null;
  const { closedDays } = hours;
  const periods = (all: readonly OpenPeriod[]) =>
    all.length === 0
      ? t('day-closed')
      : [...all]
          .sort((a, b) => a.startMinute - b.startMinute)
          .map((one) => {
            const words = periodWordsOf(one, locale);
            return words.kind === 'all-day'
              ? t('all-day')
              : t(words.kind, { start: words.start, end: words.end });
          });
  const row = (key: string, name: string, all: readonly OpenPeriod[], label: string | null) => {
    const said = periods(all);
    return (
      <div key={key}>
        <dt>
          {name}
          {label === null ? null : (
            <small>
              <bdi>{label}</bdi>
            </small>
          )}
        </dt>
        <dd className="num">
          {typeof said === 'string' ? said : said.map((one) => <span key={one}>{one}</span>)}
        </dd>
      </div>
    );
  };
  const special = hours.specialDays.filter(
    ({ date }) => closedDays === null || date < closedDays.firstDate || date > closedDays.lastDate,
  );
  return (
    <section className="shop-box sh-box">
      <h2>{t('title')}</h2>
      <StoreStatus hours={hours} />
      <dl className="shop-facts">
        {weekRows(hours.week, locale).map(({ day, name, periods: all }) =>
          row(String(day), name, all, null),
        )}
      </dl>
      {special.length === 0 && closedDays === null ? null : (
        <>
          <h3>{t('special-days')}</h3>
          <dl className="shop-facts">
            {closedDays === null ? null : (
              <div key="closed">
                <dt>
                  {closedDays.firstDate === closedDays.lastDate
                    ? fullDay(closedDays.firstDate, locale)
                    : t('days', {
                        first: fullDay(closedDays.firstDate, locale),
                        last: fullDay(closedDays.lastDate, locale),
                      })}
                </dt>
                <dd>{t('day-closed')}</dd>
              </div>
            )}
            {special.map(({ date, periods: all, label }) =>
              row(date, fullDay(date, locale), all, label),
            )}
          </dl>
        </>
      )}
      <p className="sh-ahead">{t('zone', { zone: zoneLabel(hours.zone, locale) })}</p>
    </section>
  );
}
