import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import type { PayoutFunding, PayoutMoney } from './types.ts';

/**
 * Says that payouts wait for the platform's own money at Stripe: how much is there and needed, or
 * that the balance could not be read (never shown as zero). A payout approved above the limit can be
 * passed by smaller ones, so it is named. Nothing while every payout can go.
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
  const { available, pending, missing, aboveLimit } = check;
  const unread = available === null || pending === null;
  return (
    <Banner tone="attention" title={t(unread ? 'unreadable-title' : 'short-title', waiting)}>
      {unread ? (
        <p>
          {t('unreadable', { time })} {check.current ? t('next-try') : null}
        </p>
      ) : (
        <>
          <p>{t('short')}</p>
          <p className="mt-1">
            {t('amounts', {
              available: money(available),
              needed: money(check.needed),
              pending: money(pending),
              time,
            })}
          </p>
          {missing === null ? null : (
            <p className="mt-1">{t('missing', { missing: money(missing) })}</p>
          )}
        </>
      )}
      {aboveLimit === null || unread ? null : (
        <p className="mt-1">
          {t.rich('above-limit', {
            count: aboveLimit.count,
            ref: shortId(aboveLimit.payoutId),
            amount: money(aboveLimit.amount),
            link: (chunks) => (
              <a
                className="font-medium text-link underline"
                href={`/payouts/${encodeURIComponent(aboveLimit.payoutId)}`}
              >
                {chunks}
              </a>
            ),
          })}
        </p>
      )}
      {check.current ? null : <p className="mt-1">{t('stale')}</p>}
    </Banner>
  );
}
