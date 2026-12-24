import { Badge } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { rangeLabel } from '../report/report-format.ts';
import { FLEETS } from '../delivery-costs-types.ts';
import { statusOf, type Invoice } from './invoice-types.ts';

/** "10 to decide", "Confirmed", "Voided": the state of an invoice in a list or beside its number. */
export function InvoiceBadge({ invoice }: { readonly invoice: Invoice }) {
  const t = useTranslations('delivery-costs.invoices.status');
  const { key, tone } = statusOf(invoice);
  return <Badge tone={tone}>{t(key, { count: invoice.undecidedCount })}</Badge>;
}

/** A courier's name; a code this panel does not know yet is shown as it is. */
export function useFleetName(): (code: string) => string {
  const t = useTranslations('delivery-costs.fleet');
  // Stable, so a list built with it is not read again on every render.
  return useCallback(
    (code) => {
      const known = FLEETS.find((fleet) => fleet === code);
      return known === undefined ? code : t(known);
    },
    [t],
  );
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
