import type { Id, Temporal } from '@mondapac/shared-kernel';
import { marketDayOf, type MarketDay, type TaxedAmount } from './facts';

/**
 * The seller's registration for the Market's indirect tax as ordering froze it on the seller order
 * (ADR-0073 decision 2). `unknown`: the seller had no recorded answer, or the order is older than the
 * record. It is never read as "not registered".
 */
export const SELLER_TAX_STATUSES = ['registered', 'not-registered', 'unknown'] as const;
export type SellerTaxStatus = (typeof SELLER_TAX_STATUSES)[number];

/** A paid seller order (its order confirmation) or a succeeded refund (its credit note). */
export type SellerTaxKind = 'sale' | 'refund';

/** Goods of one document line, tax included, with the tax rate frozen on the line. */
export interface SellerTaxLine {
  readonly goods: TaxedAmount;
  /** Null when no tax was saved on the line: its tax is unknown, not 0. */
  readonly rateBps: number | null;
  /**
   * The part of the discount Mondapac paid. The seller is paid it on top of `goods`, so it is part of
   * the seller's sale, and the saved tax is on it too (ADR-0073, addendum of 26 Dec 2026).
   */
  readonly platformDiscount: bigint;
}

/** What the owners say of one document's tax, beside its sale or refund fact. */
export interface SellerTaxSource {
  /** Of the seller order; for a refund, of the seller order it refunds. */
  readonly sellerRegistered: boolean | null;
  /** The seller's own zone now (IANA id); null when `sellers` has none for it. */
  readonly sellerZone: string | null;
  readonly lines: readonly SellerTaxLine[];
}

/** The sale or refund a tax fact belongs to. Amounts are positive for both kinds. */
export interface SellerTaxDocument {
  readonly kind: SellerTaxKind;
  /** The seller order of a sale, the refund of a refund. */
  readonly sourceId: string;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  /** Without the delivery on the document: Mondapac supplies it, so it is never the seller's tax. */
  readonly goods: TaxedAmount;
  /** When it was paid, or when the refund succeeded. */
  readonly occurredAt: Temporal.Instant;
}

/**
 * The seller's goods on one document, tax included, each amount in exactly one part: what the buyer
 * paid plus the discounts Mondapac paid, which is what the seller was paid for them.
 */
export interface SellerTaxParts {
  /** Taxed at a rate above 0. */
  readonly taxable: bigint;
  /** Taxed at 0 because of the goods (GST-free in Australia). */
  readonly taxFree: bigint;
  /** Taxed at 0 because the seller was not registered. */
  readonly unregistered: bigint;
  /** No tax was saved, so nobody can tell. */
  readonly unrecorded: bigint;
  /** The tax saved on the goods. */
  readonly tax: bigint;
}

/** One document as `reporting.seller_tax_facts` holds it. */
export interface SellerTaxFact extends SellerTaxDocument, SellerTaxParts {
  readonly status: SellerTaxStatus;
  /** False when any line has no saved tax: the document's tax is then not known. */
  readonly taxRecorded: boolean;
  /** The zone the day is counted in, kept with the fact (ADR-0073 decision 9). */
  readonly sellerZone: string;
  readonly sellerDay: MarketDay;
}

/** What a tax fact never changes once recorded. */
export type SellerTaxIdentity = Pick<
  SellerTaxFact,
  'orderId' | 'sellerOrderId' | 'sellerId' | 'currency' | 'sellerZone'
>;

/** Null, no recorded answer, is "unknown": never "not registered". */
export const taxStatusOf = (registered: boolean | null): SellerTaxStatus =>
  registered === null ? 'unknown' : registered ? 'registered' : 'not-registered';

/**
 * The tax fact of one document, from the values frozen on the order: no rate, registration or
 * category is looked up again. The lines add up to the document's goods and its saved tax, or it
 * throws, so a sum of facts equals the sum of the documents, and of the discounts Mondapac paid on
 * them, to the minor unit.
 */
export function sellerTaxFactOf(
  document: SellerTaxDocument,
  source: SellerTaxSource,
  zone: string,
): SellerTaxFact {
  const status = taxStatusOf(source.sellerRegistered);
  let taxable = 0n;
  let taxFree = 0n;
  let unregistered = 0n;
  let unrecorded = 0n;
  let tax = 0n;
  let paid = 0n;
  for (const { goods, rateBps, platformDiscount } of source.lines) {
    if (platformDiscount < 0n) {
      throw new RangeError(
        `reporting: ${document.kind} ${document.sourceId} has a negative discount`,
      );
    }
    paid += goods.amount;
    tax += goods.tax;
    const sold = goods.amount + platformDiscount;
    // The rate first: an amount that was taxed is shown as taxed, whatever the status says.
    if (rateBps === null) unrecorded += sold;
    else if (rateBps > 0) taxable += sold;
    else if (status === 'not-registered') unregistered += sold;
    else taxFree += sold;
  }
  if (paid !== document.goods.amount || tax !== document.goods.tax) {
    throw new RangeError(
      `reporting: the tax lines of ${document.kind} ${document.sourceId} do not add up to its goods`,
    );
  }
  return {
    ...document,
    status,
    taxRecorded: source.lines.every((line) => line.rateBps !== null),
    sellerZone: zone,
    sellerDay: marketDayOf(document.occurredAt, zone),
    taxable,
    taxFree,
    unregistered,
    unrecorded,
    tax,
  };
}

/** The documents of one kind, seller and status in a period, added up. */
export interface SellerTaxGroup extends SellerTaxParts {
  readonly sellerId: Id<'Seller'>;
  readonly status: SellerTaxStatus;
  readonly kind: SellerTaxKind;
  readonly documents: number;
  /** Of `documents`, those without a saved tax. */
  readonly withoutTax: number;
}

/** Sales or refunds of one report row: positive amounts, refunds too. */
export interface SellerTaxTotals extends SellerTaxParts {
  readonly documents: number;
  readonly withoutTax: number;
}

/** One seller under one status: a seller whose status changed in the period has two rows. */
export interface SellerTaxRow {
  readonly sellerId: Id<'Seller'>;
  readonly status: SellerTaxStatus;
  readonly sales: SellerTaxTotals;
  readonly refunds: SellerTaxTotals;
}

const NONE: SellerTaxTotals = {
  documents: 0,
  withoutTax: 0,
  taxable: 0n,
  taxFree: 0n,
  unregistered: 0n,
  unrecorded: 0n,
  tax: 0n,
};

/** Every part of the goods, tax included: the row's sales, or what was refunded of goods. */
export const sellerTaxGoods = (totals: SellerTaxParts): bigint =>
  totals.taxable + totals.taxFree + totals.unregistered + totals.unrecorded;

/** The report's rows, by seller and then status in the order of {@link SELLER_TAX_STATUSES}. */
export function sellerTaxRows(groups: readonly SellerTaxGroup[]): SellerTaxRow[] {
  const rows = new Map<string, SellerTaxRow>();
  for (const { sellerId, status, kind, ...totals } of groups) {
    const key = `${sellerId}|${SELLER_TAX_STATUSES.indexOf(status)}`;
    const row = rows.get(key) ?? { sellerId, status, sales: NONE, refunds: NONE };
    rows.set(key, kind === 'sale' ? { ...row, sales: totals } : { ...row, refunds: totals });
  }
  return [...rows.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
}
