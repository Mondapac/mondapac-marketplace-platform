'use client';

import { useTranslations } from 'next-intl';
import { useLimits } from '../limits/use-limits.tsx';
import type { LimitWords } from '../limits/types.ts';
import { SettingsForm } from './settings-form.tsx';
import { WALLET_LIMIT_ACTIONS, WALLET_LIMITS_PATH } from './types.ts';

/** Settings › Customer wallet: the switch of the wallet, and its limits and times. */
export function SettingsPanel({
  canManage,
  canManageLimits,
  csrfToken,
}: {
  readonly canManage: boolean;
  readonly canManageLimits: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('wallet.limits');
  const wordsOf = (setting: string): LimitWords =>
    // A number this panel does not know yet is shown by its code, never hidden.
    t.has(`setting.${setting}.name`)
      ? { name: t(`setting.${setting}.name`), help: t(`setting.${setting}.help`) }
      : { name: setting, help: '' };
  const limits = useLimits({
    title: t('title'),
    description: t('description'),
    path: WALLET_LIMITS_PATH,
    actions: WALLET_LIMIT_ACTIONS,
    wordsOf,
    canManage: canManageLimits,
    csrfToken,
  });
  return (
    <SettingsForm
      canManage={canManage}
      canManageLimits={canManageLimits}
      csrfToken={csrfToken}
      limits={limits}
    />
  );
}
