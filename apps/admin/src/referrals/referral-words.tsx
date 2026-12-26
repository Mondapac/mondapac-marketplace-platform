'use client';

import { Badge, DataList, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { andText } from '../shared/intl.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import {
  SIDES,
  isBeingPaid,
  type ReferralRow,
  type ReferralStatus,
  type RewardTerms,
  type Side,
  type TermsDraft,
} from './types.ts';

/** "$10.00 store credit, 500 points and $5.00 coupon, good for 30 days": the coupon last, as its days follow it. */
export function useRewardWords(): (reward: RewardTerms, currency: string) => string {
  const t = useTranslations('buyer-referral.reward');
  const locale = useLocale();
  return useCallback(
    ({ creditMinor, coupon, points }, currency) => {
      const credit =
        creditMinor === null
          ? null
          : t('credit', { amount: formatMinor(creditMinor, currency, locale) });
      const given =
        coupon === null
          ? null
          : t(coupon.days === null ? 'coupon' : 'coupon-days', {
              amount: formatMinor(coupon.amountMinor, currency, locale),
              count: coupon.days ?? 0,
            });
      const parts = [credit, points === null ? null : t('points', { count: points }), given].filter(
        (part) => part !== null,
      );
      return parts.length === 0 ? '—' : andText(parts, locale);
    },
    [t, locale],
  );
}

/** One version of the reward in words. */
export function TermsSummary({
  terms,
  currency,
  nameOf,
}: {
  readonly terms: TermsDraft;
  readonly currency: string;
  /** The name of a promotion the admin may choose; any other shows by its short id. */
  readonly nameOf?: ((promotionId: string) => string | undefined) | undefined;
}) {
  const t = useTranslations('buyer-referral.terms');
  const locale = useLocale();
  const reward = useRewardWords();
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const side = (name: Side) => {
    const { coupon } = terms[name];
    return [
      { label: t(name), value: reward(terms[name], currency) },
      ...(coupon === null
        ? []
        : [
            {
              label: t(`${name}-coupon`),
              value:
                nameOf?.(coupon.promotionId) ?? t('promotion', { id: shortId(coupon.promotionId) }),
            },
          ]),
    ];
  };
  return (
    <DataList
      missing=""
      rows={[
        ...SIDES.flatMap(side),
        {
          label: t('first-order'),
          value:
            terms.minFirstOrderMinor === '0'
              ? t('first-order-any', { count: terms.qualifyWithinDays })
              : t('first-order-value', {
                  amount: money(terms.minFirstOrderMinor),
                  count: terms.qualifyWithinDays,
                }),
        },
        { label: t('friends'), value: t('friends-value', { count: terms.maxRewardedPerReferrer }) },
        {
          label: t('budget'),
          value: t('budget-value', { amount: money(terms.monthlyBudgetMinor) }),
        },
      ]}
    />
  );
}

export function ProgramBadges({ enabled, testMode }: Pick<TermsDraft, 'enabled' | 'testMode'>) {
  const t = useTranslations('buyer-referral.state');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={enabled ? 'success' : 'neutral'}>{t(enabled ? 'on' : 'off')}</Badge>
      {testMode ? <Badge tone="neutral">{t('test')}</Badge> : null}
    </span>
  );
}

const TONE: Readonly<Record<ReferralStatus, BadgeTone>> = {
  PENDING: 'info',
  WAITING: 'info',
  HELD: 'attention',
  QUALIFIED: 'success',
  REJECTED: 'critical',
  EXPIRED: 'neutral',
};
export function ReferralStatusBadge({ row }: { readonly row: ReferralRow }) {
  const t = useTranslations('buyer-referral');
  return row.status === 'HELD' && isBeingPaid(row, Date.now()) ? (
    <Badge tone="info">{t('status.PAYING')}</Badge>
  ) : (
    <Badge tone={TONE[row.status]}>{t(`status.${row.status}`)}</Badge>
  );
}
