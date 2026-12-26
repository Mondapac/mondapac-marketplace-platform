'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatMoney } from '../../format/money.ts';
import { isolate } from '../../i18n/bidi.ts';
import { useInviteWords } from '../../invite/use-invite-words.ts';
import type { MyInvites } from '../invite/invite-api.ts';
import type { EarnWay, MyPoints, PointsReward } from './points-api.ts';
import { usePointsWords } from './use-points-words.ts';
import type { NextStep } from './next-step.ts';
import type { FirstOrder } from './rewards-api.ts';
import { useChooseCoupon } from './use-coupon.ts';
import { useRewardWords } from './use-reward-words.ts';

/** The one thing worth doing next (./next-step.ts). */
export function NextStepCard({ step }: { readonly step: NextStep }) {
  const { t, locale, timeZone, valueOf } = useRewardWords();
  const choose = useChooseCoupon(timeZone);
  const { days } = step;
  const coupon = step.kind === 'coupon' ? step.coupon : null;
  const store = coupon?.store ? isolate(coupon.store.name, locale) : null;
  return (
    <section className="rw-side" aria-labelledby="rw-next-h">
      <p className="rw-kicker">{t('next')}</p>
      <h2 id="rw-next-h" tabIndex={-1}>
        {step.kind === 'credit'
          ? t('use-credit', { amount: formatMoney(step.credit.amount, locale) })
          : step.coupon.reward.kind === 'free-delivery'
            ? t('use-free-delivery')
            : store === null
              ? t('save', { value: valueOf(step.coupon) })
              : t('save-at', { value: valueOf(step.coupon), store })}
      </h2>
      <p>
        {t(step.kind === 'credit' ? 'credit-ends-soon' : 'ends-soon', { days })}
        {coupon?.minSpend
          ? ` ${t('needs', { amount: formatMoney(coupon.minSpend, locale) })}`
          : null}
      </p>
      {coupon === null ? (
        <Link className="btn" href="/offers">
          {t('start')}
        </Link>
      ) : (
        <button type="button" className="btn" onClick={() => choose(coupon, { toStore: true })}>
          {store === null ? t('use-this') : t('shop-at', { store })}
        </button>
      )}
    </section>
  );
}

/** Nothing ends soon, and one more store finishes the mission of the month. */
export function MissionStepCard({ mission }: { readonly mission: EarnWay }) {
  const { t } = useRewardWords();
  const { t: words } = usePointsWords();
  return (
    <section className="rw-side" aria-labelledby="rw-next-h">
      <p className="rw-kicker">{t('next')}</p>
      <h2 id="rw-next-h" tabIndex={-1}>
        {words('mission-title')}
      </h2>
      <p>
        {words('mission-body', { count: mission.points })} {words('more-paid')}
      </p>
      <Link className="btn" href="/">
        {t('start')}
      </Link>
    </section>
  );
}

/** Nothing ends soon, and the points are enough for a reward. */
export function PointsStepCard({
  points,
  reward,
}: {
  readonly points: MyPoints;
  readonly reward: PointsReward;
}) {
  const { t } = useRewardWords();
  const { t: words, inTextOf } = usePointsWords();
  return (
    <section className="rw-side" aria-labelledby="rw-next-h">
      <p className="rw-kicker">{t('next')}</p>
      <h2 id="rw-next-h" tabIndex={-1}>
        {words('step-title', { reward: inTextOf(reward.benefit) })}
      </h2>
      <p>
        {words('step-body', {
          cost: words('count', { count: reward.points }),
          have: words('count', { count: points.available }),
        })}
      </p>
      <Link className="btn" href="#points">
        {words('step-button')}
      </Link>
    </section>
  );
}

/** The last of the next steps: nothing ends soon, and there are rewards left for friends. */
export function InviteStepCard({ invites }: { readonly invites: MyInvites }) {
  const { t } = useRewardWords();
  const invite = useTranslations('account.invite');
  const { moneyOf } = useInviteWords();
  return (
    <section className="rw-side" aria-labelledby="rw-next-h">
      <p className="rw-kicker">{t('next')}</p>
      <h2 id="rw-next-h" tabIndex={-1}>
        {invite('step-title', { get: moneyOf(invites.mine.total) })}
      </h2>
      <p>{invite('step-body', { give: moneyOf(invites.friend.reward.total) })}</p>
      <Link className="btn" href="/account/invite">
        {invite('step-button')}
      </Link>
    </section>
  );
}

/** A buyer with nothing here yet; the first-order discount only when the server says it is there. */
export function WelcomeCard({ firstOrder }: { readonly firstOrder: FirstOrder | null }) {
  const { t, locale, valueOf } = useRewardWords();
  const cap = firstOrder?.reward.kind === 'percent' ? firstOrder.cap : null;
  return (
    <section className="rw-side" aria-labelledby="rw-welcome-h">
      <h2 id="rw-welcome-h" tabIndex={-1}>
        {t('welcome')}
      </h2>
      {firstOrder === null ? (
        <p>{t('welcome-body')}</p>
      ) : (
        <p>
          <b>
            {cap === null
              ? t('first-order', { value: valueOf(firstOrder) })
              : t('first-order-cap', {
                  value: valueOf(firstOrder),
                  cap: formatMoney(cap, locale),
                })}
          </b>
          {firstOrder.minSpend === null
            ? t('first-order-any')
            : t('first-order-from', { amount: formatMoney(firstOrder.minSpend, locale) })}
        </p>
      )}
      <Link className="btn" href="/">
        {t('start')}
      </Link>
    </section>
  );
}
