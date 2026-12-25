'use client';

import { Badge, DataList, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { percentOf } from '../commission/types.ts';
import { formatMinor } from '../wallet/money.ts';
import {
  type CommissionReward,
  type RewardState,
  type SellerReferralStatus,
  type SellerTermsDraft,
} from './types.ts';

/** "10% commission for 3 months, saving up to $75.00", a line for each part of a reward. */
export function useCommissionWords(): (
  reward: CommissionReward,
  currency: string,
) => readonly string[] {
  const t = useTranslations('seller-referral.reward');
  const locale = useLocale();
  return useCallback(
    ({ rate, amount }, currency) => [
      ...(rate === null
        ? []
        : [
            t(rate.capMinor === null ? 'rate' : 'rate-capped', {
              percent: percentOf(rate.rateBps, locale),
              count: rate.months,
              most: rate.capMinor === null ? '' : formatMinor(rate.capMinor, currency, locale),
            }),
          ]),
      ...(amount === null
        ? []
        : [
            t('amount', {
              amount: formatMinor(amount.amountMinor, currency, locale),
              count: amount.months,
            }),
          ]),
      ...(rate === null && amount === null ? [t('nothing')] : []),
    ],
    [t, locale],
  );
}

export function RewardLines({ lines }: { readonly lines: readonly string[] }) {
  return (
    <span className="flex flex-col">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}

/** One version of the terms in words. */
export function SellerTermsSummary({
  terms,
  currency,
}: {
  readonly terms: SellerTermsDraft;
  readonly currency: string;
}) {
  const t = useTranslations('seller-referral.terms');
  const locale = useLocale();
  const reward = useCommissionWords();
  return (
    <DataList
      missing=""
      rows={[
        {
          label: t('goal'),
          value: t('goal-value', {
            amount: formatMinor(terms.goalMinor, currency, locale),
            count: terms.goalDays,
          }),
        },
        { label: t('referrer'), value: <RewardLines lines={reward(terms.referrer, currency)} /> },
        { label: t('limit'), value: t('limit-value', { count: terms.yearlyLimit }) },
        { label: t('shop'), value: <RewardLines lines={reward(terms.shop, currency)} /> },
        ...(terms.shop.rate === null
          ? []
          : [{ label: t('start'), value: t(`start-value.${terms.shopRateStart}`) }]),
      ]}
    />
  );
}

export function OpenBadge({ open }: { readonly open: boolean }) {
  const t = useTranslations('seller-referral.state');
  return <Badge tone={open ? 'success' : 'neutral'}>{t(open ? 'on' : 'off')}</Badge>;
}

const TONE: Readonly<Record<SellerReferralStatus, BadgeTone>> = {
  JOINED: 'neutral',
  RUNNING: 'info',
  HELD: 'attention',
  REACHED: 'success',
  EXPIRED: 'neutral',
  REJECTED: 'critical',
};
export function SellerReferralBadge({ status }: { readonly status: SellerReferralStatus }) {
  const t = useTranslations('seller-referral.status');
  return <Badge tone={TONE[status]}>{t(status)}</Badge>;
}

/** What became of the reward: a reached referral whose reward is not given yet waits. */
export type RewardWord = RewardState | 'WAITS' | 'EARLY' | 'NEVER';
export const rewardWordOf = ({
  status,
  rewardState,
  earlyRateAt,
}: {
  readonly status: SellerReferralStatus;
  readonly rewardState: RewardState;
  readonly earlyRateAt: string | null;
}): RewardWord =>
  rewardState !== 'NONE'
    ? rewardState
    : status === 'REACHED'
      ? 'WAITS'
      : earlyRateAt !== null
        ? 'EARLY'
        : status === 'EXPIRED' || status === 'REJECTED'
          ? 'NEVER'
          : 'NONE';
