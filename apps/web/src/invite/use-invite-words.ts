'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../format/money.ts';
import { isolate } from '../i18n/bidi.ts';
import type { Money } from '../storefront/types.ts';
import type { InviteReward } from './friend-offer.ts';

/** The words of an invite's rewards and of the order it takes. */
export function useInviteWords() {
  const t = useTranslations('invite.reward');
  const locale = useLocale();
  const moneyOf = (money: Money) => formatMoney(money, locale, { whole: true });
  const pointsOf = (count: number) => t('points', { count });
  /** "A$10", "500 points" or "A$10 and 500 points"; money alone also when there is nothing. */
  const sumOf = (money: Money, points: number): string =>
    points === 0
      ? moneyOf(money)
      : money.amount === 0
        ? pointsOf(points)
        : t('with-points', { reward: moneyOf(money), points: pointsOf(points) });
  /** What the coupon asks for and how long it is good. */
  const couponTermsOf = ({ coupon }: InviteReward): string =>
    [
      coupon?.minSpend == null ? '' : t('coupon-min', { amount: moneyOf(coupon.minSpend) }),
      coupon?.days == null ? '' : t('coupon-days', { days: coupon.days }),
    ]
      .filter((words) => words !== '')
      .join(' ');
  /** What the points are called and where they are used; '' without points. */
  const pointsWhereOf = ({ points }: InviteReward): string => {
    if (points === null) return '';
    return points.name === null
      ? t('points-where')
      : t('points-where-name', { name: isolate(points.name, locale) });
  };
  return {
    moneyOf,
    sumOf,
    /** What a reward is, in short. */
    worthOf: ({ total, points }: InviteReward): string => sumOf(total, points?.count ?? 0),
    /** "A$10 of store credit", "A coupon for A$10 off", "500 points", or several of them. */
    rewardOf: ({ credit, coupon, points }: InviteReward): string => {
      if (credit !== null && coupon !== null && points !== null) {
        return t('all-three', {
          credit: moneyOf(credit),
          coupon: moneyOf(coupon.amount),
          points: pointsOf(points.count),
        });
      }
      const money =
        coupon === null
          ? credit && t('credit', { amount: moneyOf(credit) })
          : credit === null
            ? t('coupon', { amount: moneyOf(coupon.amount) })
            : t('both', { credit: moneyOf(credit), coupon: moneyOf(coupon.amount) });
      if (points === null) return money ?? '';
      const given = pointsOf(points.count);
      return money === null ? given : t('with-points', { reward: money, points: given });
    },
    couponTermsOf,
    pointsWhereOf,
    /** What the coupon asks for and how long it is good, and where the points go: a sentence each. */
    termsOf: (reward: InviteReward): string =>
      [couponTermsOf(reward), pointsWhereOf(reward)].filter((words) => words !== '').join(' '),
    /** The order the invite takes. */
    orderOf: (minOrder: Money | null): string =>
      minOrder === null ? t('order-any') : t('order-from', { amount: moneyOf(minOrder) }),
  };
}
