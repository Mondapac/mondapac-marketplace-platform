'use client';

import { Badge, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { shortInstant } from '../catalog/format.ts';
import { formatMinor } from '../price/money.ts';
import { numberFormat } from '../shared/intl.ts';
import type { EarnedReward, ReferralProgress, ReferralSideReward, ReferralTerms } from './types.ts';

const TONES: Readonly<Record<ReferralProgress, BadgeTone>> = {
  waiting: 'neutral',
  'on-the-way': 'info',
  reached: 'success',
  ended: 'neutral',
};

export function ProgressBadge({ progress }: { readonly progress: ReferralProgress }) {
  const t = useTranslations('referrals');
  return <Badge tone={TONES[progress]}>{t(`progress.${progress}`)}</Badge>;
}

function usePercent(): (bps: number) => string {
  const locale = useLocale();
  return (bps) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
}

/** What one side gets by the terms, one line for each part. */
export function SideReward({
  reward: { rate, amount },
  currency,
}: {
  readonly reward: ReferralSideReward;
  readonly currency: string;
}) {
  const t = useTranslations('referrals.terms');
  const locale = useLocale();
  const percent = usePercent();
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const lines = [
    ...(amount === null
      ? []
      : [t('amount', { amount: money(amount.amountMinor), months: amount.months })]),
    ...(rate === null
      ? []
      : [
          rate.capMinor === null
            ? t('rate-no-cap', { rate: percent(rate.rateBps), months: rate.months })
            : t('rate', {
                rate: percent(rate.rateBps),
                months: rate.months,
                cap: money(rate.capMinor),
              }),
        ]),
  ];
  if (lines.length === 0) return t('nothing');
  return (
    <span className="flex flex-col gap-1">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}

/** The terms an admin published, as sentences. */
export function useTermsRows(
  terms: ReferralTerms,
): readonly { readonly label: string; readonly value: ReactNode }[] {
  const t = useTranslations('referrals.terms');
  const locale = useLocale();
  const { currency } = terms;
  return [
    { label: t('you-get'), value: <SideReward reward={terms.referrer} currency={currency} /> },
    { label: t('shop-gets'), value: <SideReward reward={terms.shop} currency={currency} /> },
    {
      label: t('goal'),
      value: t('goal-text', {
        goal: formatMinor(terms.goalMinor, currency, locale),
        days: terms.goalDays,
      }),
    },
    {
      label: t('start'),
      value: t(
        terms.shopRateStart === 'APPROVAL' && terms.shop.rate !== null
          ? 'start-approval'
          : 'start-goal',
      ),
    },
    { label: t('limit'), value: t('limit-text', { count: terms.yearlyLimit }) },
  ];
}

/** What a shop has from one referral, one line for each part with how much of it is used. */
export function EarnedRewards({
  rewards,
  timeZone,
}: {
  readonly rewards: readonly EarnedReward[];
  readonly timeZone: string | null;
}) {
  const t = useTranslations('referrals.reward');
  const locale = useLocale();
  const percent = usePercent();
  return (
    <ul className="flex flex-col gap-2">
      {rewards.map((reward) => {
        const money = (minor: string) => formatMinor(minor, reward.currency, locale);
        const ends = shortInstant(reward.endsAt, locale, timeZone);
        const later = new Date(reward.startsAt).getTime() > Date.now();
        return (
          <li key={`${reward.kind}-${reward.startsAt}`} className="flex flex-col">
            <span className="tabular-nums">
              {reward.kind === 'RATE'
                ? t('rate', { rate: percent(reward.rateBps ?? 0) })
                : t('amount', { amount: money(reward.capMinor ?? '0') })}
            </span>
            <span className="text-fg-muted tabular-nums">
              {reward.kind === 'RATE' && reward.capMinor !== null
                ? t('saved-of', { used: money(reward.usedMinor), cap: money(reward.capMinor) })
                : t('used', { used: money(reward.usedMinor) })}
            </span>
            <span className="text-fg-muted">
              {later
                ? t('from-until', {
                    start: shortInstant(reward.startsAt, locale, timeZone),
                    end: ends,
                  })
                : t(new Date(reward.endsAt).getTime() > Date.now() ? 'until' : 'over', {
                    end: ends,
                  })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
