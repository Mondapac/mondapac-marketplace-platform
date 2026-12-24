import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMinor } from '../price/money.ts';
import { DisputeHelp } from './dispute-help.tsx';
import type { OwnDispute } from './types.ts';

/**
 * What the seller is told about a disputed order, and nothing more: that the payment is disputed
 * and held, with a reason category, the seller's own deadline and how to contact us; or that the
 * dispute closed and what was taken. Nothing is shown for a closed dispute that took nothing.
 * Never the bank's reason or date, card or buyer data.
 */
export function DisputeNotice({
  dispute,
  supportEmail = '',
  reference,
}: {
  readonly dispute: OwnDispute | null;
  readonly supportEmail?: string;
  /** The order's reference, for the subject of the mail. */
  readonly reference?: string;
}) {
  const t = useTranslations('disputes');
  const locale = useLocale();
  if (dispute === null) return null;
  if (dispute.open) {
    return (
      <Banner tone="critical" title={t('badge')}>
        <div className="flex flex-col gap-1">
          <p>{t('held')}</p>
          <DisputeHelp dispute={dispute} supportEmail={supportEmail} reference={reference} />
        </div>
      </Banner>
    );
  }
  if (dispute.recoveredAmount === null) return null;
  return (
    <Banner tone="attention">
      {t('closed-recovered', {
        amount: formatMinor(
          dispute.recoveredAmount.amountMinor,
          dispute.recoveredAmount.currency,
          locale,
        ),
      })}
    </Banner>
  );
}
