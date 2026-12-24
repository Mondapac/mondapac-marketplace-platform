'use client';

import { Badge, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { BudgetBar } from '../promotions/promotion-labels.tsx';
import { formatMinor } from '../wallet/money.ts';
import { budgetUseOf, type Campaign, type CampaignRow, type CampaignState } from './types.ts';

const STATE_TONE: Readonly<Record<CampaignState, BadgeTone>> = {
  DRAFT: 'neutral',
  SCHEDULED: 'info',
  RUNNING: 'success',
  ENDED: 'neutral',
};

export function CampaignStateBadge({ state }: { readonly state: CampaignState }) {
  const t = useTranslations('campaigns');
  return <Badge tone={STATE_TONE[state]}>{t(`state.${state}`)}</Badge>;
}

/** "Ramadan and Eid al-Fitr 2027"; the key when the template left the Market's settings. */
export function occasionText({
  occasion,
  occasionName,
}: Pick<CampaignRow, 'occasion' | 'occasionName'>): string | null {
  return occasion === null ? null : `${occasionName ?? occasion.key} ${occasion.year}`;
}

/** The budget of a campaign with its bar, or what was spent when it has no total limit. */
export function CampaignBudget({ campaign }: { readonly campaign: Campaign }) {
  const t = useTranslations('campaigns');
  const locale = useLocale();
  const { budgetMinor, spentMinor, currency } = campaign;
  const use = budgetUseOf(campaign);
  return budgetMinor === null || use === null ? (
    <span>{t('no-limit', { spent: formatMinor(spentMinor, currency, locale) })}</span>
  ) : (
    <BudgetBar
      name={campaign.name}
      currency={currency}
      budgetMinor={budgetMinor}
      spentMinor={spentMinor}
      use={use}
    />
  );
}
