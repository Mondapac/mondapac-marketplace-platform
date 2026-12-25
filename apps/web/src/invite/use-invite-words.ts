'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../format/money.ts';
import type { Money } from '../storefront/types.ts';
import type { InviteReward } from './friend-offer.ts';

/** The words of an invite's rewards and of the order it takes. */
export function useInviteWords() {
  const t = useTranslations('invite.reward');
  const locale = useLocale();
  const moneyOf = (money: Money) => formatMoney(money, locale, { whole: true });
  return {
    moneyOf,
    /** "A$10 of store credit", "A coupon for A$10 off", or both. */
    rewardOf: ({ credit, coupon, total }: InviteReward): string =>
      coupon === null
        ? t('credit', { amount: moneyOf(credit ?? total) })
        : credit === null
          ? t('coupon', { amount: moneyOf(coupon.amount) })
          : t('both', { credit: moneyOf(credit), coupon: moneyOf(coupon.amount) }),
    /** What the coupon asks for and how long it is good, a sentence each; empty without a coupon. */
    couponTermsOf: ({ coupon }: InviteReward): string => {
      if (coupon === null) return '';
      const { minSpend, days } = coupon;
      return [
        ...(minSpend === null ? [] : [t('coupon-min', { amount: moneyOf(minSpend) })]),
        ...(days === null ? [] : [t('coupon-days', { days })]),
      ].join(' ');
    },
    /** The order the invite takes. */
    orderOf: (minOrder: Money | null): string =>
      minOrder === null ? t('order-any') : t('order-from', { amount: moneyOf(minOrder) }),
  };
}
