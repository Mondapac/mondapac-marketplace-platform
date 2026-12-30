import { Badge } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { rangeLabel } from '../report/report-format.ts';
import { statusOf, type Invoice } from './invoice-types.ts';

/** "10 to decide", "Confirmed", "Voided": the state of an invoice in a list or beside its number. */
export function InvoiceBadge({ invoice }: { readonly invoice: Invoice }) {
  const t = useTranslations('delivery-costs.invoices.status');
  const { key, tone } = statusOf(invoice);
  return <Badge tone={tone}>{t(key, { count: invoice.undecidedCount })}</Badge>;
}

/** "1 to 23 Dec": the days of the deliveries an invoice bills; null when they are not known. */
export function usePeriodLabel(): (
  invoice: Pick<Invoice, 'periodFrom' | 'periodTo'>,
) => string | null {
  const t = useTranslations('delivery-costs.report');
  const locale = useLocale();
  return useCallback(
    ({ periodFrom, periodTo }) =>
      periodFrom === null || periodTo === null
        ? null
        : rangeLabel({ from: periodFrom, to: periodTo }, locale, (from, to) =>
            t('range', { from, to }),
          ),
    [t, locale],
  );
}
