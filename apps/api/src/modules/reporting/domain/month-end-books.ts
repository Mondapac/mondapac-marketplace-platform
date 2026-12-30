import type { Id } from '@mondapac/shared-kernel';
import type { MarketDay } from './facts';
import type { MonthEndMonth } from './month-end';

// What a month end package is made of (accounting 3.2): the books of one month as their owners gave them,
// and the equations they must hold. Money is in minor units of the currency beside it, and amounts of two
// currencies are never added. Unknown is null, never 0.

export interface MonthEndSales {
  readonly day: MarketDay;
  readonly currency: string;
  readonly storeOrders: number;
  /** Goods and delivery with their tax, and the tax in them. */
  readonly goods: bigint;
  readonly goodsTax: bigint;
  readonly delivery: bigint;
  readonly deliveryTax: bigint;
  /** Store orders with a paid delivery whose tax nobody saved: it is not in `deliveryTax`. */
  readonly deliveryTaxNotKnown: number;
}

export interface MonthEndRefunds {
  readonly day: MarketDay;
  readonly currency: string;
  readonly refunds: number;
  /** The whole refunds, delivery included. */
  readonly amount: bigint;
  readonly tax: bigint;
  readonly delivery: bigint;
  readonly deliveryTax: bigint;
}

/** The commission of a day by the day it happened, one row for each kind; amounts as stored, never negative. */
export interface MonthEndCommission {
  readonly day: MarketDay;
  readonly currency: string;
  readonly kind: string;
  readonly entries: number;
  readonly amount: bigint;
}

export interface MonthEndFees {
  readonly day: MarketDay;
  readonly kind: 'payment-processing' | 'dispute';
  readonly currency: string;
  readonly fees: number;
  /** With the tax. */
  readonly amount: bigint;
  /** The tax of those that state one. */
  readonly tax: bigint;
  /** How many state none: how much tax is in them is not known. */
  readonly withoutTax: number;
}

export interface MonthEndCourierInvoice {
  readonly invoiceId: string;
  readonly day: MarketDay;
  readonly fleet: string;
  readonly currency: string;
  readonly billed: bigint | null;
  readonly tax: bigint | null;
}

/** One kind of a seller's ledger: signed, a credit of the seller above 0. */
export interface MonthEndLedger {
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly kind: string;
  /** Recorded before the month, and in it. */
  readonly before: bigint;
  readonly month: bigint;
  readonly entries: number;
}

/** One movement of payout money. `paid` is what left the platform, below 0 when it came back. */
export interface MonthEndPayout {
  readonly payoutId: string;
  readonly sellerId: Id<'Seller'>;
  readonly day: MarketDay;
  readonly kind: string;
  readonly currency: string;
  readonly paid: bigint;
  /** What this movement put on its way to the seller, below 0 when it arrived or was given up. */
  readonly onItsWay: bigint;
}

/** What the payouts of a seller come to at an instant. */
export interface MonthEndPaid {
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly paid: bigint;
  readonly onItsWay: bigint;
}

export interface MonthEndSellerBooks {
  readonly ledger: readonly MonthEndLedger[];
  readonly payouts: readonly MonthEndPayout[];
  readonly paidBefore: readonly MonthEndPaid[];
  /** The same two books read once more, up to the end of the month: what the parts must add up to. */
  readonly closing: readonly {
    readonly sellerId: Id<'Seller'>;
    readonly currency: string;
    readonly ledger: bigint;
    readonly paid: bigint;
    readonly onItsWay: bigint;
  }[];
}

export interface MonthEndCreditMovement {
  readonly day: MarketDay;
  readonly kind: string;
  readonly currency: string;
  readonly entries: number;
  /** What it did to the credit Mondapac owes buyers. */
  readonly amount: bigint;
}

export interface MonthEndCreditBooks {
  readonly opening: ReadonlyMap<string, bigint>;
  readonly movements: readonly MonthEndCreditMovement[];
  /** Read once more, up to the end of the month. */
  readonly closing: ReadonlyMap<string, bigint>;
}

export interface MonthEndCheck {
  readonly day: MarketDay;
  readonly check: string;
  /** `not-run` also when nobody ever looked: never a match. */
  readonly state: 'match' | 'differences' | 'not-run';
  readonly compared: number | null;
  readonly found: number | null;
}

export interface MonthEndBooks {
  readonly month: MonthEndMonth;
  /** The currency of the Market's prices. */
  readonly currency: string;
  readonly sales: readonly MonthEndSales[];
  readonly refunds: readonly MonthEndRefunds[];
  readonly commission: readonly MonthEndCommission[];
  readonly fees: readonly MonthEndFees[];
  readonly invoices: readonly MonthEndCourierInvoice[];
  readonly sellers: MonthEndSellerBooks;
  readonly credit: MonthEndCreditBooks;
  /** Orders paid in the month of which not every fee is known yet. */
  readonly ordersWithUnknownFees: number;
}

/** One seller at the end of the month. Above 0: Mondapac owes the seller; below 0: the seller owes. */
export interface SellerBalance {
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly opening: bigint;
  /** What the ledger of the month added, payouts not counted. */
  readonly earned: bigint;
  /** What was paid out or put on its way in the month. */
  readonly payouts: bigint;
  readonly closing: bigint;
  /** Already taken off the balance, but not with the seller yet. */
  readonly onItsWay: bigint;
}

const bySellerAndCurrency = (sellerId: string, currency: string) => `${sellerId}|${currency}`;

/**
 * The balance of every seller with a figure in the books, by id. Null when a seller's parts do not add up to
 * the same books read once more: then something is missing, and there is no package.
 */
export function sellerBalances(books: MonthEndSellerBooks): readonly SellerBalance[] | null {
  const totals = new Map<
    string,
    { sellerId: Id<'Seller'>; currency: string; opening: bigint; earned: bigint; payouts: bigint }
  >();
  const at = (sellerId: Id<'Seller'>, currency: string) => {
    const key = bySellerAndCurrency(sellerId, currency);
    const known = totals.get(key) ?? { sellerId, currency, opening: 0n, earned: 0n, payouts: 0n };
    totals.set(key, known);
    return known;
  };
  for (const row of books.ledger) {
    const total = at(row.sellerId, row.currency);
    total.opening += row.before;
    total.earned += row.month;
  }
  for (const row of books.paidBefore) {
    at(row.sellerId, row.currency).opening -= row.paid + row.onItsWay;
  }
  for (const row of books.payouts) {
    at(row.sellerId, row.currency).payouts -= row.paid + row.onItsWay;
  }
  const closings = new Map(
    books.closing.map((row) => [bySellerAndCurrency(row.sellerId, row.currency), row]),
  );
  if ([...closings.keys()].some((key) => !totals.has(key))) return null;
  const balances: SellerBalance[] = [];
  for (const [key, total] of totals) {
    const read = closings.get(key);
    const closing = total.opening + total.earned + total.payouts;
    if (closing !== (read === undefined ? 0n : read.ledger - read.paid - read.onItsWay))
      return null;
    balances.push({ ...total, closing, onItsWay: read?.onItsWay ?? 0n });
  }
  return balances.sort((a, b) =>
    bySellerAndCurrency(a.sellerId, a.currency) < bySellerAndCurrency(b.sellerId, b.currency)
      ? -1
      : 1,
  );
}

/** Whether the store credit at the start and what happened in the month make what is owed at its end. */
export function creditTies({ opening, movements, closing }: MonthEndCreditBooks): boolean {
  const sums = new Map(opening);
  for (const { currency, amount } of movements) {
    sums.set(currency, (sums.get(currency) ?? 0n) + amount);
  }
  return [...new Set([...sums.keys(), ...closing.keys()])].every(
    (currency) => (sums.get(currency) ?? 0n) === (closing.get(currency) ?? 0n),
  );
}
