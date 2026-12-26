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
  unsaved,
  onState = 'on',
  className = 'px-5 pt-4',
}: {
  /** The message group with the four states. */
  readonly messages: string;
  readonly enabled: boolean;
  readonly waitingFor: DiscountsWait | null;
  /** The switch on the page differs from the saved one. */
  readonly unsaved: boolean;
  /** The message of "on", for a discount that works in more than one way. */
  readonly onState?: string;
  /** The space round it; by default that of a settings card. */
  readonly className?: string;
}) {
  // messages: by caller
  const t = useTranslations(messages);
  const state =
    waitingFor === null ? (enabled ? onState : 'off') : enabled ? 'waiting-on' : 'waiting-off';
  return (
    <div className={className}>
      <Banner
        tone={waitingFor !== null ? 'attention' : enabled ? 'success' : 'info'}
        title={t(`${state}.title`)}
      >
        {waitingFor === null ? null : <p className="m-0">{t(`${state}.body`)}</p>}
        {unsaved ? <p className="m-0">{t('unsaved')}</p> : null}
      </Banner>
    </div>
  );
}
