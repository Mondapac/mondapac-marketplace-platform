import { formatNumber } from '../../format/number.ts';
import { ltr } from '../../i18n/bidi.ts';
import { usePointsWords } from './use-points-words.ts';
import type { EarnWay, MyActivities } from './points-api.ts';

/** What the open ways could still give, were there no most for a month. */
const openPoints = (ways: readonly EarnWay[]): number =>
  ways
    .filter(({ standing }) => standing === 'OPEN')
    .reduce((sum, way) => sum + way.points * turnsLeft(way), 0);
const turnsLeft = ({ perMonth, done }: EarnWay): number =>
  perMonth === null ? 1 : Math.max(1, perMonth - done);

/**
 * The ways to more points beside a purchase (marketing plan PR 6.5): what each gives, how far the buyer
 * is this month, and why one stops. Every number is the server's.
 */
export function EarnMore({ activities }: { readonly activities: MyActivities }) {
  const { t, locale } = usePointsWords();
  const { left } = activities;
  // What is once for good is no news to a buyer who never had it and cannot get it: a first order that
  // comes while the month has no points left is not made up for later.
  const ways = activities.ways.filter(
    ({ kind, standing, done }) =>
      !(kind === 'first-order' && standing !== 'OPEN' && done === 0) &&
      !(kind === 'account' && standing === 'DONE' && done === 0),
  );
  if (ways.length === 0) return null;
  // Each way stands for itself: the last points of a budget can be enough for one and not for another.
  const isOpen = ways.some(({ standing }) => standing === 'OPEN');
  const waits = ways.find(({ standing }) => standing === 'LIMIT' || standing === 'PAUSED');
  const isShort = left > 0 && openPoints(ways) > left;
  /** Near the most of a month the next one gives more than the one after it. */
  const givesEach = (way: EarnWay) => turnsLeft(way) > 1 && way.points * turnsLeft(way) <= left;
  const state = (way: EarnWay): string | null => {
    const { kind, standing, done, shops, perMonth } = way;
    if (standing === 'DONE')
      return t(perMonth === null && shops === null ? 'way-done' : 'way-done-month');
    if (standing !== 'OPEN') return t(kind === 'account' ? 'way-not-now' : 'way-next-month');
    // The mission can ask for fewer stores than before: the next order brings it.
    if (shops !== null && done >= shops) return t('way-next-order');
    if (kind === 'stores') return t('way-progress', { done, all: shops ?? done });
    if (perMonth === null) return null;
    return done === 0
      ? t('way-times', { count: perMonth })
      : t('way-progress', { done, all: perMonth });
  };
  return (
    <>
      <h3>{t('more-title')}</h3>
      <p className="rw-note">
        {isOpen
          ? `${isShort ? t('more-left', { count: left }) : t('more-body')} ${t('more-paid')}`
          : t(
              waits === undefined
                ? 'more-all-done'
                : waits.standing === 'LIMIT'
                  ? 'more-limit'
                  : 'more-paused',
            )}
      </p>
      <ul className="pt-list">
        {ways.map((way) => (
          <li key={way.kind}>
            <div>
              <b>{t(`way-${way.kind}`, { count: way.shops ?? 0 })}</b>
              {way.kind === 'account' && way.standing !== 'OPEN' ? null : (
                <small>{t(`way-${way.kind}-how`)}</small>
              )}
            </div>
            {/* What it gives counts only while it can be got: near the most of a month it is less. */}
            {way.standing !== 'OPEN' ? null : (
              <b className="pt-cost">
                {t(givesEach(way) ? 'more-each' : 'more', {
                  count: way.points,
                  value: ltr(`+${formatNumber(way.points, locale)}`, locale),
                })}
              </b>
            )}
            {state(way) === null ? null : <span>{state(way)}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}
