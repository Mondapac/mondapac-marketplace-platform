'use client';

import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import type { LimitWords } from '../limits/types.ts';
import { useLimits } from '../limits/use-limits.tsx';
import { PromotionsSettingsPanel } from './promotions-settings-panel.tsx';
import { PROMOTION_LIMIT_ACTIONS, PROMOTION_LIMITS_PATH } from './types.ts';

const GROUPS = [
  {
    key: 'discounts',
    settings: [
      'line-discount-cap',
      'seller-max-discount',
      'approval-above-discount',
      'new-seller-days',
    ],
  },
  {
    key: 'referral',
    settings: [
      'referral-max-reward',
      'referral-max-friends',
      'referral-days',
      'payment-fee-rate',
      'payment-fee-fixed',
    ],
  },
  {
    key: 'cashback',
    settings: ['cashback-max-rate', 'cashback-max-amount', 'cashback-seller-min-rate'],
  },
  { key: 'coupons', settings: ['apology-per-order', 'staff-month', 'gift-per-customer-month'] },
] as const;

/** Settings > Promotion rules: the settings with one Save, and the limits, each changed on its own. */
export function PromotionRules(
  props: Omit<ComponentProps<typeof PromotionsSettingsPanel>, 'limits'>,
) {
  const t = useTranslations('promotionsSettings.limits');
  const limits = useLimits({
    title: t('title'),
    description: t('description'),
    wordsOf: (setting: string): LimitWords =>
      // A limit this panel does not know yet is shown by its code, never hidden.
      t.has(`setting.${setting}.name`)
        ? { name: t(`setting.${setting}.name`), help: t(`setting.${setting}.help`) }
        : { name: setting, help: '' },
    groups: GROUPS.map(({ key, settings }) => ({ title: t(`group.${key}`), settings })),
    path: PROMOTION_LIMITS_PATH,
    actions: PROMOTION_LIMIT_ACTIONS,
    canManage: props.canManageSwitch,
    csrfToken: props.csrfToken,
  });
  return <PromotionsSettingsPanel {...props} limits={limits} />;
}
