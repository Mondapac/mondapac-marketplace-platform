import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { FileCell, WorkbookSheet } from '../../../platform/list-export';
import type { MonthEndBooks, MonthEndCheck, SellerBalance } from '../domain/month-end-books';
import { taxAsFarAsKnown } from '../domain/month-end-figures';
import type { MonthEndChanges, MonthEndFigures, MonthEndLine } from '../domain/month-end-figures';
import type { MonthEndMonth } from '../domain/month-end';

// The files of a month end package (accounting 3.2). One table is one CSV file and one sheet of the
// workbook, from the same cells, so the two can never say different things. No buyer, order or bank detail.

/** One table: `name` is the file's name and the sheet's. */
export type MonthEndTable = WorkbookSheet;

export interface MonthEndPackageContent {
  readonly books: MonthEndBooks;
  readonly balances: readonly SellerBalance[];
  readonly figures: MonthEndFigures;
  readonly checks: readonly MonthEndCheck[];
  /** The sellers whose payouts have an open difference in the money checks when it is made. */
  readonly openDifferences: ReadonlySet<Id<'Seller'>>;
  readonly storeNames: ReadonlyMap<Id<'Seller'>, string>;
  readonly version: number;
  /** Null: the first version. */
  readonly changes: MonthEndChanges | null;
}

const LINE_NAMES: Readonly<Record<string, string>> = {
  'sales.goods': 'Goods sold, with tax',
  'sales.goods-tax': 'Tax in the goods',
  'sales.delivery': 'Delivery charged to buyers, with tax',
  'sales.delivery-tax': 'Tax in the delivery',
  'sales.store-orders': 'Store orders paid',
  'sales.delivery-tax-not-known': 'Store orders without a saved tax on the delivery',
  'refunds.amount': 'Refunded to buyers, with tax',
  'refunds.tax': 'Tax in the refunds',
  'refunds.delivery': 'Part of this for delivery, with tax',
  'refunds.delivery-tax': 'Tax in the refunded delivery',
  'refunds.refunds': 'Refunds',
  'commission.charged': 'Commission charged to sellers',
  'commission.given-back': 'Commission given back with refunds',
  'commission.tax-charged': 'Tax on the commission',
  'commission.tax-given-back': 'Tax on the commission given back',
  'commission.seller-cashback': 'Cashback paid by sellers',
  'commission.seller-cashback-returned': 'Cashback returned to sellers',
  'payment-fees.payment-processing': 'Card fees, with tax',
  'payment-fees.dispute': 'Dispute fees, with tax',
  'payment-fees.tax': 'Tax in the fees, as far as Stripe stated it',
  'payment-fees.without-tax': 'Fees without a stated tax',
  'payment-fees.orders-not-known': 'Orders with a fee that is not known yet',
  'courier-invoices.billed': 'Billed by couriers, with tax',
  'courier-invoices.tax': 'Tax in the courier invoices',
  'courier-invoices.invoices': 'Courier invoices',
  'courier-invoices.without-tax': 'Courier invoices without a known amount or tax',
  'seller-balances.opening': 'Seller balances at the start of the month',
  'seller-balances.sale': 'Goods of sellers sold',
  'seller-balances.shipping': 'Delivery earned by sellers',
  'seller-balances.commission': 'Commission',
  'seller-balances.refund-sale': 'Refunds taken from sellers',
  'seller-balances.refund-shipping': 'Refunded delivery taken from sellers',
  'seller-balances.refund-commission': 'Commission given back',
  'seller-balances.dispute-debit': 'Lost disputes taken from sellers',
  'seller-balances.dispute-reinstate': 'Disputes given back to sellers',
  'seller-balances.cashback-seller': 'Cashback paid by sellers',
  'seller-balances.refund-cashback-seller': 'Cashback returned to sellers',
  'seller-balances.commission-tax': 'Tax on the commission',
  'seller-balances.refund-commission-tax': 'Tax on the commission given back',
  'seller-balances.seller-points': 'Extra points paid by sellers',
  'seller-balances.seller-points-tax': 'Tax on the extra points',
  'seller-balances.refund-seller-points': 'Extra points given back to sellers',
  'seller-balances.refund-seller-points-tax': 'Tax on the extra points given back',
  'seller-balances.payouts': 'Payouts to sellers',
  'seller-balances.closing': 'Seller balances at the end of the month',
  'seller-balances.owed-to-sellers': 'Part of this we owe to sellers',
  'seller-balances.owed-by-sellers': 'Part of this sellers owe us',
  'seller-balances.on-its-way': 'Payouts on their way, already taken off the balance',
  'store-credit.opening': 'Store credit owed to buyers at the start of the month',
  'store-credit.closing': 'Store credit owed to buyers at the end of the month',
  'store-credit.grant-promo': 'Given by Mondapac',
  'store-credit.grant-refund': 'Given instead of money back',
  'store-credit.hold': 'Kept for orders in progress',
  'store-credit.capture': 'Spent on orders',
  'store-credit.release': 'Released from orders that did not go on',
  'store-credit.expire': 'Expired',
  'store-credit.clawback': 'Taken back',
  'store-credit.return': 'Returned with refunds',
  'store-credit.settle': 'Paid out in money',
  'store-credit.reverse': 'Corrected',
};

/** The line's name in the files; a kind added later shows as it is stored. */
export const lineName = (line: string): string => LINE_NAMES[line] ?? line.replace(/^[^.]*\./, '');

const PART_NAMES: Readonly<Record<string, string>> = {
  sales: 'Sales',
  refunds: 'Refunds',
  commission: 'Commission',
  'payment-fees': 'Payment fees',
  payouts: 'Payouts',
  'courier-invoices': 'Courier invoices',
  'store-credit': 'Store credit',
  'seller-balances': 'Seller balances',
  'money-checks': 'Money checks',
};
const partOf = (line: string) => line.slice(0, line.indexOf('.'));

const money = (minor: bigint | null, currency: string): FileCell =>
  minor === null ? null : { minor, currency };

const valueCell = (
  value: bigint | null | undefined,
  { unit, currency }: Pick<MonthEndLine, 'unit' | 'currency'>,
): FileCell => {
  if (value === undefined) return 'not in this version';
  if (value === null) return 'not known';
  return unit === 'money' ? { minor: value, currency } : Number(value);
};

/** Every table of the package, the summary first. `changes` only from the second version on. */
export function monthEndTables(content: MonthEndPackageContent): readonly MonthEndTable[] {
  const { books, balances, figures, checks, storeNames, openDifferences, changes, version } =
    content;
  const store = (id: Id<'Seller'>): FileCell => storeNames.get(id) ?? null;
  const tables: MonthEndTable[] = [
    {
      name: 'summary',
      rows: [
        ['Part', 'Line', 'Currency', 'Amount or count'],
        ...figures.lines.map((row): FileCell[] => [
          PART_NAMES[partOf(row.line)] ?? partOf(row.line),
          lineName(row.line),
          row.currency,
          valueCell(row.value, row),
        ]),
      ],
    },
  ];
  if (changes !== null) {
    tables.push({
      name: 'changes',
      rows: [
        ['Part', 'Line', 'Currency', `Version ${version - 1}`, `Version ${version}`, 'Difference'],
        ...changes.lines.map((row): FileCell[] => [
          PART_NAMES[partOf(row.line)] ?? partOf(row.line),
          lineName(row.line),
          row.currency,
          valueCell(row.before, row),
          valueCell(row.after, row),
          valueCell(row.difference, row),
        ]),
        ...changes.parts
          .filter((part) => !changes.lines.some(({ line }) => partOf(line) === part))
          .map((part): FileCell[] => [
            PART_NAMES[part]!,
            'The totals are the same, single rows changed',
            '',
            null,
            null,
            null,
          ]),
      ],
    });
  }
  tables.push(
    {
      name: 'sales',
      rows: [
        [
          'Day',
          'Currency',
          'Store orders',
          'Goods with tax',
          'Tax in the goods',
          'Delivery with tax',
          'Tax in the delivery, as far as saved',
          'Store orders without a saved tax on the delivery',
        ],
        ...books.sales.map((row): FileCell[] => [
          row.day,
          row.currency,
          row.storeOrders,
          money(row.goods, row.currency),
          money(row.goodsTax, row.currency),
          money(row.delivery, row.currency),
          money(taxAsFarAsKnown(row.deliveryTax, row.deliveryTaxNotKnown), row.currency),
          row.deliveryTaxNotKnown,
        ]),
      ],
    },
    {
      name: 'refunds',
      rows: [
        [
          'Day',
          'Currency',
          'Refunds',
          'Refunded with tax',
          'Tax in it',
          'Of it delivery with tax',
          'Tax in the delivery',
        ],
        ...books.refunds.map((row): FileCell[] => [
          row.day,
          row.currency,
          row.refunds,
          money(row.amount, row.currency),
          money(row.tax, row.currency),
          money(row.delivery, row.currency),
          money(row.deliveryTax, row.currency),
        ]),
      ],
    },
    {
      name: 'commission',
      rows: [
        ['Day', 'Kind', 'Currency', 'Entries', 'Amount'],
        ...books.commission.map((row): FileCell[] => [
          row.day,
          row.kind,
          row.currency,
          row.entries,
          money(row.amount, row.currency),
        ]),
      ],
    },
    {
      name: 'payment-fees',
      rows: [
        [
          'Day',
          'Kind',
          'Currency',
          'Fees',
          'Amount with tax',
          'Tax as far as stated',
          'Fees without a stated tax',
        ],
        ...books.fees.map((row): FileCell[] => [
          row.day,
          row.kind,
          row.currency,
          row.fees,
          money(row.amount, row.currency),
          money(taxAsFarAsKnown(row.tax, row.withoutTax), row.currency),
          row.withoutTax,
        ]),
      ],
    },
    {
      name: 'payouts',
      rows: [
        ['Day', 'Payout', 'Seller', 'Store', 'Movement', 'Currency', 'Paid out', 'Put on its way'],
        ...books.sellers.payouts.map((row): FileCell[] => [
          row.day,
          row.payoutId,
          row.sellerId,
          store(row.sellerId),
          row.kind,
          row.currency,
          money(row.paid, row.currency),
          money(row.onItsWay, row.currency),
        ]),
      ],
    },
    {
      name: 'courier-invoices',
      rows: [
        ['Day', 'Invoice', 'Courier', 'Currency', 'Billed with tax', 'Tax in it'],
        ...books.invoices.map((row): FileCell[] => [
          row.day,
          row.invoiceId,
          row.fleet,
          row.currency,
          money(row.billed, row.currency),
          money(row.tax, row.currency),
        ]),
      ],
    },
    {
      name: 'store-credit',
      rows: [
        ['Day', 'Kind', 'Currency', 'Entries', 'Change of what is owed to buyers'],
        ...books.credit.movements.map((row): FileCell[] => [
          row.day,
          row.kind,
          row.currency,
          row.entries,
          money(row.amount, row.currency),
        ]),
      ],
    },
    {
      name: 'seller-balances',
      rows: [
        [
          'Seller',
          'Store',
          'Currency',
          'Balance at the start',
          'Earned in the month',
          'Payouts in the month',
          'Balance at the end',
          'On its way, already taken off',
          'Open difference in the money checks',
        ],
        ...balances.map((row): FileCell[] => [
          row.sellerId,
          store(row.sellerId),
          row.currency,
          money(row.opening, row.currency),
          money(row.earned, row.currency),
          money(row.payouts, row.currency),
          money(row.closing, row.currency),
          money(row.onItsWay, row.currency),
          openDifferences.has(row.sellerId) ? 'yes' : 'no',
        ]),
      ],
    },
    {
      name: 'money-checks',
      rows: [
        ['Day', 'Check', 'Result', 'Compared', 'Differences found'],
        ...checks.map((row): FileCell[] => [
          row.day,
          row.check,
          row.state,
          row.compared,
          row.found,
        ]),
      ],
    },
  );
  return tables;
}

/** What the reader of the files must know. English, as the files are for the accountant. */
export function monthEndReadme(facts: {
  readonly month: MonthEndMonth;
  readonly firstDay: string;
  readonly lastDay: string;
  readonly marketId: string;
  readonly zone: string;
  readonly version: number;
  readonly madeAt: Temporal.Instant;
  readonly incomplete: boolean;
}): string {
  const { month, firstDay, lastDay, marketId, zone, version, madeAt, incomplete } = facts;
  const made = madeAt.toZonedDateTimeISO(zone);
  const at = `${made.toPlainDate().toString()} ${made.toPlainTime().toString({ smallestUnit: 'minute' })}`;
  return [
    `Mondapac month end package, Market ${marketId}, ${month}, version ${version}`,
    '',
    `Days: ${firstDay} to ${lastDay}, in the time zone ${zone}.`,
    `Made on ${at}. What changed later is not in this version.`,
    ...(incomplete
      ? ['NOT COMPLETE: some fees, taxes or courier invoices of the month are not known yet.']
      : []),
    '',
    'HOW TO READ IT',
    '- The CSV files and the sheets of the workbook hold the same rows.',
    '- Amounts are in the currency beside them. Two currencies are never added up.',
    '- An empty amount, or "not known", is not known. It is not 0.',
    '- The month is not locked. When something of it changes, a new version is made, and the file "changes"',
    '  shows every line that is not the same as in the version before. Older versions stay as they were.',
    '',
    'HOW THE PARTS FIT TOGETHER',
    '- Sales count on the day the order was paid, with orders cancelled later. What was given back is in the',
    '  refunds, on the day of the refund.',
    '- Commission counts on the day it happened. In the seller balances it counts when it was recorded, which',
    '  can be a few minutes later, so the two can differ at the first and the last day of a month.',
    '- Seller balances: the start, plus earned, plus payouts (below zero), is the end. A balance',
    '  below zero is owed by the seller. The end of one month is the start of the next.',
    '- The seller balances are not the "Owed to sellers" of the Overview page: that is what can be paid now, and a',
    '  seller who owes Mondapac does not make it smaller.',
    '- An order whose card or dispute fee is not known yet counts in the month it was paid, also when the',
    '  dispute came later.',
    '- A payout is taken off a balance when it is sent. What is not with the seller yet is "on its way".',
    '- Store credit: the start and every change of the month make the end.',
    '- "Open difference: yes" means that the money checks found something about a payout of this seller that',
    '  nobody closed yet, for example a transfer that Stripe took back.',
    '- The money checks are as they were when the package was made. "not-run" is not a match.',
    '',
    'WHAT IS NOT IN IT',
    '- Fees Stripe charges for the account or for payouts, outside orders.',
    '- Names, addresses or bank details of buyers and sellers. A seller is an id and a store name.',
    '- It is not a tax return.',
    '',
  ].join('\r\n');
}
