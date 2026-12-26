'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { DiscountsWait } from './types.ts';

/**
 * What buyers get now of a discount that Mondapac pays for, from the saved settings, never from the
 * draft: while the discount waits for the tax adviser's answer, nothing, on or off.
 */
export function DiscountStatus({
  messages,
  enabled,
  waitingFor,
}: {
  /** The message group with the four states. */
  readonly messages: string;
  readonly enabled: boolean;
  readonly waitingFor: DiscountsWait | null;
}) {
  // messages: by caller
  const t = useTranslations(messages);
  const state =
    waitingFor === null ? (enabled ? 'on' : 'off') : enabled ? 'waiting-on' : 'waiting-off';
  return (
    <div className="px-5 pt-4">
      <Banner
        tone={waitingFor !== null ? 'attention' : enabled ? 'success' : 'info'}
        title={t(`${state}.title`)}
      >
        {waitingFor === null ? null : t(`${state}.body`)}
      </Banner>
    </div>
  );
}
