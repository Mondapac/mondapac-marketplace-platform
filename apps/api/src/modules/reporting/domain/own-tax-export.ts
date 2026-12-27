import type { OwnTaxReport } from './own-tax-report';
import { moneyCell, type DailyExportCell } from './daily-export';
import type { DayRange } from './period';

// The file of the card "Mondapac's GST": the rows and totals of the page, each with what it lacks, so
// that a figure never leaves the page as complete when it is not.

export const OWN_TAX_HEADER: readonly string[] = [
  'Item',
  'From',
  'To',
  'Currency',
  'Amount excl. tax (minor units)',
  'Tax (minor units)',
  'State',
  'Documents without saved tax',
];

const ITEMS = {
  commission: 'Commission, after refunds',
  delivery: 'Delivery charged, after refunds',
  'courier-invoices': 'Courier invoices',
  fees: 'Card and dispute fees',
} as const;

/** The rows of the report's days; while not registered, of the 12 months its income is of. */
export function ownTaxExportRows(
  report: Extract<OwnTaxReport, { readonly history: 'complete' }>,
  range: DayRange,
  currency: string,
): DailyExportCell[][] {
  const line = (
    item: string,
    net: bigint | null,
    tax: bigint | null,
    state: string,
    missing: number | '' = '',
    { from, to }: DayRange = range,
  ): DailyExportCell[] => [
    item,
    from,
    to,
    currency,
    net === null ? '' : moneyCell(net),
    tax === null ? '' : moneyCell(tax),
    state,
    missing,
  ];
  if (report.status === 'not-registered') {
    const { income, days } = report;
    const of = (item: string, amount: bigint | null) =>
      line(item, amount, null, 'not registered', '', days);
    return [
      of('Commission and delivery, last 12 months', income.income),
      of('Refunded of it', income.refunded),
      of('Limit to register', income.limit),
    ];
  }
  const { rows, totals, incomplete, ordersWithUnknownFees, feesInOtherCurrencies } = report.figures;
  const state = incomplete ? 'incomplete' : 'complete';
  return [
    ...rows.map(({ id, net, tax, waitsForAdviser, missing }) =>
      line(
        ITEMS[id],
        net,
        tax,
        waitsForAdviser
          ? 'waiting for adviser'
          : tax === null
            ? 'unknown'
            : missing > 0
              ? 'incomplete'
              : 'complete',
        missing,
      ),
    ),
    line('Tax collected', null, totals?.collected ?? null, state),
    line('Tax paid on costs', null, totals?.paid ?? null, state),
    line('Tax to pay (negative: refund due)', null, totals?.toPay ?? null, state),
    ...(ordersWithUnknownFees > 0
      ? [line('Paid orders with unknown fees', null, null, 'missing', ordersWithUnknownFees)]
      : []),
    ...(feesInOtherCurrencies > 0
      ? [line('Fees in another currency', null, null, 'missing', feesInOtherCurrencies)]
      : []),
  ];
}
