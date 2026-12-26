'use client';

import { Badge, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { shortInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import type { CouponReward, CouponRow, CouponSource, CouponState, CouponStatus } from './types.ts';

const STATUS_TONE: Readonly<Record<CouponStatus, BadgeTone>> = {
  ACTIVE: 'success',
  SCHEDULED: 'info',
  PAUSED: 'neutral',
  USED_UP: 'neutral',
  EXPIRED: 'neutral',
  CANCELLED: 'neutral',
};
const STATE_TONE: Readonly<Record<CouponState, BadgeTone>> = {
  ready: 'success',
  held: 'info',
  used: 'neutral',
  ended: 'neutral',
  cancelled: 'neutral',
};

function TestBadge() {
  const t = useTranslations('coupons');
  return (
    <span title={t('test-help')}>
      <Badge tone="neutral">{t('test')}</Badge>
    </span>
  );
}

/** The state of a row of the Coupons list. */
export function CouponStatusBadges({
  status,
  testMode,
}: {
  readonly status: CouponStatus;
  readonly testMode: boolean;
}) {
  const t = useTranslations('coupons');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>
      {testMode ? <TestBadge /> : null}
    </span>
  );
}

/** The state of one customer's coupon. */
export function CouponStateBadges({
  state,
  testMode,
}: {
  readonly state: CouponState;
  readonly testMode: boolean;
}) {
  const t = useTranslations('coupons');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={STATE_TONE[state]}>{t(`state.${state}`)}</Badge>
      {testMode ? <TestBadge /> : null}
    </span>
  );
}

/** "15% off", "$10.00 off" or "Free delivery". */
export function useRewardText(): (reward: CouponReward, currency: string) => string {
  const t = useTranslations('coupons');
  const locale = useLocale();
  return useCallback(
    (reward, currency) =>
      reward.kind === 'FREE_DELIVERY'
        ? t('reward-free-delivery')
        : t('reward', {
            value:
              reward.amountMinor === null
                ? numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
                    (reward.bps ?? 0) / 10_000,
                  )
                : formatMinor(reward.amountMinor, currency, locale),
          }),
    [t, locale],
  );
}

/** "$15.00 off · Apology, given 24 Dec 2026, 10:00 am": which one of a customer's coupons it is. */
export function useCouponDetail(
  zone: string,
): (coupon: {
  readonly reward: CouponReward;
  readonly currency: string;
  readonly source: CouponSource;
  readonly givenAt: string;
}) => string {
  const t = useTranslations('coupons');
  const locale = useLocale();
  const rewardText = useRewardText();
  return useCallback(
    ({ reward, currency, source, givenAt }) =>
      t('detail', {
        reward: rewardText(reward, currency),
        source: t(`source.${source}`),
        when: shortInstantInZone(givenAt, locale, zone, true),
      }),
    [t, locale, rewardText, zone],
  );
}

/** What kind of coupon a row is, in the words of the list. */
export function useKindText(): (row: CouponRow) => string {
  const t = useTranslations('coupons');
  return useCallback(
    ({ kind, codes, personal }) => {
      if (personal !== null)
        return t('kind-text.personal', { source: t(`source.${personal.source}`) });
      if (codes === null) return t(kind === 'GROUP' ? 'kind-text.group' : 'kind-text.code');
      const { codes: count, minUsesPerCode: least, maxUsesPerCode: most } = codes;
      return least === most
        ? t('kind-text.codes', { count, uses: most })
        : t('kind-text.codes-range', { count, least, most });
    },
    [t],
  );
}

/** "312 of 1,000", or "41, no limit". */
export function useUsesText(): (uses: number, maxUses: number | null) => string {
  const t = useTranslations('coupons');
  return useCallback(
    (uses, maxUses) =>
      maxUses === null ? t('uses.open', { uses }) : t('uses.of', { uses, max: maxUses }),
    [t],
  );
}
