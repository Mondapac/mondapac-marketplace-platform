'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatInstantDay } from '../../format/instant.ts';
import { formatMoney } from '../../format/money.ts';
import { formatNumber } from '../../format/number.ts';
import { isolate, ltr } from '../../i18n/bidi.ts';
import { intlLocale } from '../../i18n/locale.ts';
import { useAccount } from '../account-state.tsx';
import { daysLeft } from './next-step.ts';
import type { MyCoupon } from './rewards-api.ts';

/** The words of a coupon on the Rewards page. Every number comes from the API's answer. */
export function useRewardWords() {
  const t = useTranslations('account.rewards');
  const cart = useTranslations('cart');
  const locale = useLocale();
  const { marketTimezone } = useAccount();
  // Null for a moment after signing in on the page: no day is written then, rather than a wrong one.
  const timeZone = marketTimezone;
  const tag = intlLocale(locale);

  /** "A$8", "10%" or "Free delivery". */
  const valueOf = ({ reward }: Pick<MyCoupon, 'reward'>): string =>
    reward.kind === 'free-delivery'
      ? t('free-delivery')
      : reward.kind === 'fixed'
        ? formatMoney(reward.amount, locale, { whole: true })
        : formatNumber(reward.percent / 100, locale, {
            style: 'percent',
            maximumFractionDigits: 2,
          });
  const storeOf = ({ store }: MyCoupon) => (store === null ? null : isolate(store.name, locale));
  /** The shop, the code the buyer typed, or plainly a coupon. */
  const nameOf = (coupon: MyCoupon): string =>
    storeOf(coupon) ??
    (coupon.code === null
      ? t(coupon.limitedItems ? 'some-items' : 'coupon')
      : ltr(coupon.code, locale));
  /** The conditions, in one line; empty for none. */
  const termsOf = (coupon: MyCoupon): string => {
    const { minSpend, cap, code, maxUses, uses, limitedItems, store } = coupon;
    return new Intl.ListFormat(tag, { type: 'unit', style: 'short' }).format([
      ...(minSpend === null ? [] : [t('orders-over', { amount: formatMoney(minSpend, locale) })]),
      ...(coupon.reward.kind === 'free-delivery' ? [t('one-delivery')] : []),
      ...(cap === null || coupon.reward.kind !== 'percent'
        ? []
        : [t('up-to', { amount: formatMoney(cap, locale) })]),
      ...(maxUses !== null && maxUses > 1 ? [t('uses', { used: uses, all: maxUses })] : []),
      ...(limitedItems && store === null && code !== null ? [t('some-items')] : []),
    ]);
  };
  /** The code the buyer added, where the shop's name stands first. */
  const codeOf = ({ code, store }: MyCoupon): string | null =>
    code === null || store === null ? null : cart('coupon-code', { code: ltr(code, locale) });
  const dayOf = (instant: string): string | null =>
    timeZone === null ? null : formatInstantDay(instant, locale, false, timeZone);
  return {
    t,
    locale,
    timeZone,
    valueOf,
    storeOf,
    nameOf,
    termsOf,
    codeOf,
    dayOf,
    daysOf: (endsAt: string | null, now: number) =>
      timeZone === null ? null : daysLeft(endsAt, now, timeZone),
  };
}
