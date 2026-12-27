'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortInstantInZone } from '../shared/format.ts';
import { formatMinor } from '../wallet/money.ts';
import type { LateTransfer, PayoutMoney } from './types.ts';

/**
 * A payout was given up as not sent and its transfer reached the seller after all (accounting 1.2):
 * how much, what happens with it now, and what an admin must not do. Read only.
 */
export function LateTransferNotice({
  late,
  zone,
}: {
  readonly late: LateTransfer;
  readonly zone: string;
}) {
  const t = useTranslations('payouts.late');
  const locale = useLocale();
  const money = (value: PayoutMoney) => formatMinor(value.amountMinor, value.currency, locale);
  const returned = BigInt(late.returned.amountMinor);
  const all = returned >= BigInt(late.amount.amountMinor);
  const arrived = {
    amount: money(late.amount),
    when: shortInstantInZone(late.postedAt, locale, zone),
  };
  return (
    <Banner tone="attention" title={t('title')}>
      <div className="mt-1 flex flex-col gap-1">
        <p>{t('arrived', arrived)}</p>
        {all ? null : <p>{t(late.accountUnderReview ? 'account-changed' : 'kept-back')}</p>}
        {all && late.accountUnderReview ? <p>{t('account-changed-returned')}</p> : null}
        {returned === 0n ? null : (
          <p>{all ? t('returned-all') : t('returned', { amount: money(late.returned) })}</p>
        )}
        {BigInt(late.sellerCredit.amountMinor) === 0n ? null : (
          <p>{t('owed', { amount: money(late.sellerCredit) })}</p>
        )}
      </div>
    </Banner>
  );
}
