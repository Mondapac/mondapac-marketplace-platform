import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstantInZone } from '../shared/format.ts';
import { formatMinor } from '../wallet/money.ts';
import type { PayoutFunding, PayoutMoney } from './types.ts';

/**
 * Says that payouts wait for the platform's own money at Stripe: how much is there and needed, or
 * that the balance could not be read (never shown as zero). Nothing while every payout can go.
 */
export function FundingNotice({
  check,
  zone,
}: {
  readonly check: PayoutFunding['check'];
  readonly zone: string;
}) {
  const t = useTranslations('payouts.funding');
  const locale = useLocale();
  if (check === null || check.waitingCount === 0) return null;
  const time = formatInstantInZone(check.checkedAt, locale, zone);
  const money = (value: PayoutMoney) => formatMinor(value.amountMinor, value.currency, locale);
  const waiting = { count: check.waitingCount, waiting: money(check.waiting) };
  const { available, pending } = check;
  return (
    <Banner tone="attention">
      {available === null || pending === null ? (
        <p>{t('unreadable', { ...waiting, time })}</p>
      ) : (
        <>
          <p>{t('short', waiting)}</p>
          <p>
            {t('amounts', {
              available: money(available),
              needed: money(check.needed),
              pending: money(pending),
              time,
            })}
          </p>
        </>
      )}
      {check.current ? null : <p>{t('stale')}</p>}
    </Banner>
  );
}
