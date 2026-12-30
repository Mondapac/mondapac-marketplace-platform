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
  'Documents whose tax is not claimed back',
];

const ITEMS = {
  commission: 'Commission, after refunds',
  delivery: 'Delivery charged, after refunds',
  'courier-invoices': 'Courier invoices',
  fees: 'Card and dispute fees',
} as const;

/** The rows of the report's days, after the 12 months of the income while not registered. */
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
    notClaimed: number | '' = '',
  ): DailyExportCell[] => [
    item,
    from,
    to,
    currency,
    net === null ? '' : moneyCell(net),
    tax === null ? '' : moneyCell(tax),
    state,
    missing,
    notClaimed,
  ];
  const { figures } = report;
  const incomeRows = () => {
    if (report.status !== 'not-registered') return [];
    const { income, days } = report;
    const of = (item: string, amount: bigint | null) =>
      line(item, amount, null, 'not registered', '', days);
    return [
      of('Commission and delivery, last 12 months', income.income),
      of(
        income.refundsTakenOff ? 'Refunded, taken off' : 'Refunded of it, not taken off',
        income.refunded,
      ),
      of('Limit to register', income.limit),
    ];
  };
  if (figures === null) return incomeRows();
  const total = (item: string, tax: bigint | null) =>
    line(
      item,
      null,
      tax,
      tax === null ? 'unknown' : figures.incomplete ? 'incomplete' : 'complete',
    );
  const charged = figures.deliveryTaxWhileNotRegistered;
  return [
    ...incomeRows(),
    ...figures.rows.map(({ id, net, tax, waitsForAdviser, missing, notClaimed }) =>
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
        range,
        notClaimed,
      ),
    ),
    total('Tax collected', figures.totals?.collected ?? null),
    total('Tax claimed back on costs', figures.totals?.paid ?? null),
    total('Tax to pay (negative: refund due)', figures.totals?.toPay ?? null),
    ...(charged === 0n
      ? []
      : [
          line(
            'Tax charged on deliveries while not registered or not known (in no total)',
            null,
            charged,
            'ask the tax adviser',
          ),
        ]),
    ...(figures.ordersWithUnknownFees > 0
      ? [
          line(
            'Paid orders with unknown fees',
            null,
            null,
            'missing',
            figures.ordersWithUnknownFees,
          ),
        ]
      : []),
    ...(figures.feesInOtherCurrencies > 0
      ? [line('Fees in another currency', null, null, 'missing', figures.feesInOtherCurrencies)]
      : []),
    ...(figures.notClaimedInOtherCurrencies > 0
      ? [
          line(
            'Costs in another currency, tax not claimed back',
            null,
            null,
            'in no amount',
            '',
            range,
            figures.notClaimedInOtherCurrencies,
          ),
        ]
      : []),
  ];
}
