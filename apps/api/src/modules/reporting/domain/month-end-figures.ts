import type { Id } from '@mondapac/shared-kernel';
import type { MonthEndBooks, MonthEndCheck, SellerBalance } from './month-end-books';

// The figures of a month end package (accounting 3.2): the lines of its summary, what changed since the
// version before, and the fingerprint that says whether anything did.

/** The parts of a package, in the order of its files. */
export const MONTH_END_PARTS = [
  'sales',
  'refunds',
  'commission',
  'payment-fees',
  'payouts',
  'courier-invoices',
  'store-credit',
  'seller-balances',
  'money-checks',
] as const;
export type MonthEndPart = (typeof MONTH_END_PARTS)[number];

/** One line of the summary. `line` is `<part>.<name>`; null: not known. */
export interface MonthEndLine {
  readonly line: string;
  readonly unit: 'money' | 'count';
  /** The currency of an amount; empty for a count. */
  readonly currency: string;
  readonly value: bigint | null;
}

export interface MonthEndFigures {
  readonly lines: readonly MonthEndLine[];
  /** The fingerprint of the rows of each part: two versions can differ in the days of one total. */
  readonly parts: Readonly<Record<MonthEndPart, string>>;
  /** Of all of it, the money checks too. The names of stores and when it was made are not in it. */
  readonly digest: string;
  /** Something of the month is not known yet: a fee, a tax or the amount of an invoice. */
  readonly incomplete: boolean;
}

/** What the nightly money checks said of the month when the package was made. */
export interface MonthEndChecks {
  readonly rows: readonly MonthEndCheck[];
  /** The sellers whose payouts have a difference that nobody closed yet. */
  readonly openDifferences: ReadonlySet<Id<'Seller'>>;
}

interface LineBook {
  money(line: string, currency: string, value: bigint | null): void;
  count(line: string, value: number): void;
}

function lineBook(): LineBook & { readonly all: () => readonly MonthEndLine[] } {
  const lines = new Map<string, MonthEndLine>();
  return {
    money(line, currency, value) {
      const key = `${line}|${currency}`;
      const known = lines.get(key);
      const sum =
        known === undefined
          ? value
          : known.value === null || value === null
            ? null
            : known.value + value;
      lines.set(key, { line, unit: 'money', currency, value: sum });
    },
    count(line, value) {
      const known = lines.get(line)?.value ?? 0n;
      lines.set(line, { line, unit: 'count', currency: '', value: known + BigInt(value) });
    },
    all: () => [...lines.values()],
  };
}

const COMMISSION_LINES: Readonly<Record<string, string>> = {
  commission: 'charged',
  'refund-commission': 'given-back',
  'commission-tax': 'tax-charged',
  'refund-commission-tax': 'tax-given-back',
  'cashback-seller': 'seller-cashback',
  'refund-cashback-seller': 'seller-cashback-returned',
};

/** A sum of taxes by currency: null where some are not known and the rest say nothing. */
function knownTaxes(
  rows: readonly { readonly currency: string; readonly tax: bigint; readonly notKnown: number }[],
): ReadonlyMap<string, bigint | null> {
  const sums = new Map<string, { tax: bigint; notKnown: number }>();
  for (const { currency, tax, notKnown } of rows) {
    const sum = sums.get(currency) ?? { tax: 0n, notKnown: 0 };
    sums.set(currency, { tax: sum.tax + tax, notKnown: sum.notKnown + notKnown });
  }
  return new Map(
    [...sums].map(([currency, { tax, notKnown }]) => [currency, taxAsFarAsKnown(tax, notKnown)]),
  );
}

/** A tax of 0 beside taxes that are not known says nothing: it is not known. */
export const taxAsFarAsKnown = (tax: bigint, notKnown: number): bigint | null =>
  notKnown > 0 && tax === 0n ? null : tax;

/** The summary. The fixed lines are there at 0; a kind of the ledgers only when it happened. */
export function monthEndLines(
  books: MonthEndBooks,
  balances: readonly SellerBalance[],
): readonly MonthEndLine[] {
  const book = lineBook();
  const { currency: own } = books;
  for (const line of ['goods', 'goods-tax', 'delivery', 'delivery-tax']) {
    book.money(`sales.${line}`, own, 0n);
  }
  book.count('sales.store-orders', 0);
  book.count('sales.delivery-tax-not-known', 0);
  for (const row of books.sales) {
    book.money('sales.goods', row.currency, row.goods);
    book.money('sales.goods-tax', row.currency, row.goodsTax);
    book.money('sales.delivery', row.currency, row.delivery);
    book.count('sales.store-orders', row.storeOrders);
    book.count('sales.delivery-tax-not-known', row.deliveryTaxNotKnown);
  }
  for (const [currency, tax] of knownTaxes(
    books.sales.map((row) => ({
      ...{ currency: row.currency, tax: row.deliveryTax, notKnown: row.deliveryTaxNotKnown },
    })),
  )) {
    book.money('sales.delivery-tax', currency, tax);
  }
  for (const line of ['amount', 'tax', 'delivery', 'delivery-tax']) {
    book.money(`refunds.${line}`, own, 0n);
  }
  book.count('refunds.refunds', 0);
  for (const row of books.refunds) {
    book.money('refunds.amount', row.currency, row.amount);
    book.money('refunds.tax', row.currency, row.tax);
    book.money('refunds.delivery', row.currency, row.delivery);
    book.money('refunds.delivery-tax', row.currency, row.deliveryTax);
    book.count('refunds.refunds', row.refunds);
  }
  for (const line of ['charged', 'given-back', 'tax-charged', 'tax-given-back']) {
    book.money(`commission.${line}`, own, 0n);
  }
  for (const row of books.commission) {
    const line = COMMISSION_LINES[row.kind];
    if (line === undefined) throw new Error('month end: a commission kind without a line');
    book.money(`commission.${line}`, row.currency, row.amount);
  }
  for (const line of ['payment-processing', 'dispute', 'tax']) {
    book.money(`payment-fees.${line}`, own, 0n);
  }
  book.count('payment-fees.without-tax', 0);
  for (const row of books.fees) {
    book.money(`payment-fees.${row.kind}`, row.currency, row.amount);
    book.count('payment-fees.without-tax', row.withoutTax);
  }
  for (const [currency, tax] of knownTaxes(
    books.fees.map((row) => ({ ...row, notKnown: row.withoutTax })),
  )) {
    book.money('payment-fees.tax', currency, tax);
  }
  book.count('payment-fees.orders-not-known', books.ordersWithUnknownFees);
  for (const line of ['billed', 'tax']) book.money(`courier-invoices.${line}`, own, 0n);
  book.count('courier-invoices.invoices', books.invoices.length);
  for (const row of books.invoices) {
    book.money('courier-invoices.billed', row.currency, row.billed);
    book.money('courier-invoices.tax', row.currency, row.tax);
  }
  book.count(
    'courier-invoices.without-tax',
    books.invoices.filter(({ billed, tax }) => billed === null || tax === null).length,
  );
  book.money('seller-balances.opening', own, 0n);
  for (const row of balances) book.money('seller-balances.opening', row.currency, row.opening);
  for (const row of books.sellers.ledger) {
    if (row.entries > 0) book.money(`seller-balances.${row.kind}`, row.currency, row.month);
  }
  book.money('seller-balances.payouts', own, 0n);
  for (const row of balances) book.money('seller-balances.payouts', row.currency, row.payouts);
  book.money('seller-balances.closing', own, 0n);
  book.money('seller-balances.owed-to-sellers', own, 0n);
  book.money('seller-balances.owed-by-sellers', own, 0n);
  book.money('seller-balances.on-its-way', own, 0n);
  for (const row of balances) {
    book.money('seller-balances.closing', row.currency, row.closing);
    const line = row.closing < 0n ? 'owed-by-sellers' : 'owed-to-sellers';
    book.money(
      `seller-balances.${line}`,
      row.currency,
      row.closing < 0n ? -row.closing : row.closing,
    );
    book.money('seller-balances.on-its-way', row.currency, row.onItsWay);
  }
  const { opening, movements, closing } = books.credit;
  book.money('store-credit.opening', own, 0n);
  for (const [currency, amount] of opening) book.money('store-credit.opening', currency, amount);
  for (const row of movements) book.money(`store-credit.${row.kind}`, row.currency, row.amount);
  book.money('store-credit.closing', own, 0n);
  for (const [currency, amount] of closing) book.money('store-credit.closing', currency, amount);
  return book.all();
}

const text = (value: unknown): string =>
  JSON.stringify(value, (_, inner: unknown) =>
    typeof inner === 'bigint' ? inner.toString() : inner,
  );

/** What the month says. `sha256` is the hash of a text, in hex: the domain has no crypto of its own. */
export function monthEndFigures(
  books: MonthEndBooks,
  balances: readonly SellerBalance[],
  checks: MonthEndChecks,
  sha256: (value: string) => string,
): MonthEndFigures {
  // The same rows give the same fingerprint in whatever order they were read.
  const fingerprint = (rows: readonly unknown[]) => sha256(rows.map(text).sort().join('\n'));
  const lines = monthEndLines(books, balances);
  const parts: Record<MonthEndPart, string> = {
    sales: fingerprint(books.sales),
    refunds: fingerprint(books.refunds),
    commission: fingerprint(books.commission),
    'payment-fees': fingerprint(books.fees),
    payouts: fingerprint(books.sellers.payouts),
    'courier-invoices': fingerprint(books.invoices),
    'store-credit': fingerprint([
      ...books.credit.movements,
      ...[...books.credit.opening].map((row) => ['opening', ...row]),
    ]),
    'seller-balances': fingerprint([...balances, ...books.sellers.ledger]),
    'money-checks': fingerprint([
      ...checks.rows,
      // Only a seller of the package: the others are not in its files.
      ...new Set(
        balances.map(({ sellerId }) => sellerId).filter((of) => checks.openDifferences.has(of)),
      ),
    ]),
  };
  return {
    lines,
    parts,
    digest: sha256(text([lines, MONTH_END_PARTS.map((part) => parts[part])])),
    incomplete:
      books.ordersWithUnknownFees > 0 ||
      books.sales.some(({ deliveryTaxNotKnown }) => deliveryTaxNotKnown > 0) ||
      books.fees.some(({ withoutTax }) => withoutTax > 0) ||
      books.invoices.some(({ billed, tax }) => billed === null || tax === null),
  };
}

/** One line that is not the same in two versions. An absent side: that version has no such line. */
export interface MonthEndChange {
  readonly line: string;
  readonly unit: 'money' | 'count';
  readonly currency: string;
  readonly before: bigint | null | undefined;
  readonly after: bigint | null | undefined;
  /** Null while a side is not known. A line that a version does not have counts as 0. */
  readonly difference: bigint | null;
}

export interface MonthEndChanges {
  readonly lines: readonly MonthEndChange[];
  /** The parts whose rows are not the same, also where every total is. */
  readonly parts: readonly MonthEndPart[];
}

export function monthEndChanges(
  before: Pick<MonthEndFigures, 'lines' | 'parts'>,
  after: Pick<MonthEndFigures, 'lines' | 'parts'>,
): MonthEndChanges {
  const keyOf = ({ line, currency }: MonthEndLine) => `${line}|${currency}`;
  const old = new Map(before.lines.map((row) => [keyOf(row), row]));
  const now = new Map(after.lines.map((row) => [keyOf(row), row]));
  const lines = [...new Set([...now.keys(), ...old.keys()])].flatMap((key): MonthEndChange[] => {
    const [was, is] = [old.get(key), now.get(key)];
    if (was !== undefined && is !== undefined && was.value === is.value) return [];
    const { line, unit, currency } = (is ?? was)!;
    const [from, to] = [was === undefined ? 0n : was.value, is === undefined ? 0n : is.value];
    const difference = from === null || to === null ? null : to - from;
    return [{ line, unit, currency, before: was?.value, after: is?.value, difference }];
  });
  return {
    lines,
    parts: MONTH_END_PARTS.filter((part) => before.parts[part] !== after.parts[part]),
  };
}
