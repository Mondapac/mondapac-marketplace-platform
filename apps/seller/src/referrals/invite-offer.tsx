'use client';

import { DataList } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMinor } from '../price/money.ts';
import { SideReward } from './referral-words.tsx';
import type { ReferralTerms } from './types.ts';

/** What the invited shop gets and what it has to do for it, told to that shop. */
export function InvitedTerms({ terms }: { readonly terms: ReferralTerms }) {
  const t = useTranslations('referrals.join');
  const locale = useLocale();
  const early = terms.shopRateStart === 'APPROVAL' && terms.shop.rate !== null;
  return (
    <DataList
      variant="stacked"
      missing=""
      rows={[
        {
          label: t('you-get'),
          value: <SideReward reward={terms.shop} currency={terms.currency} />,
        },
        {
          label: t('goal'),
          value: t('goal-text', {
            goal: formatMinor(terms.goalMinor, terms.currency, locale),
            days: terms.goalDays,
          }),
        },
        { label: t('start'), value: t(early ? 'start-approval' : 'start-goal') },
      ]}
    />
  );
}
