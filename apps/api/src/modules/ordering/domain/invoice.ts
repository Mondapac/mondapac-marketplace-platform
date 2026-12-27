import type { Id, Temporal } from '@mondapac/shared-kernel';
import { taxableLineAmount } from './discounts';
import type { OrderLine, OrderState, SellerOrder } from './order';

// The invoice of one paid seller order (tax 3.1; ADR-0073, addendum of 27 Dec 2026): the seller's
// goods, built from what was frozen on the order and from the names read right after its payment
// (`InvoiceFacts`). The delivery is the platform's own supply
// (ADR-0073 decision 5), so it is never on a seller's invoice. A refund never changes an invoice.

/**
 * `tax-document`: the seller was registered for the Market's indirect tax when the order was placed.
 * `plain-document`: it was not, so the invoice shows no tax and is never called a tax invoice.
 */
export const INVOICE_KINDS = ['tax-document', 'plain-document'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

/** The number series of a seller: its invoices, and the notes of refunds (`adjustment-note.ts`). */
export const INVOICE_SERIES = 'invoice';
export const ADJUSTMENT_SERIES = 'adjustment';
export type InvoiceSeries = typeof INVOICE_SERIES | typeof ADJUSTMENT_SERIES;

/** The number as people read it. The CHECK `invoices_document_number_check` repeats it. */
export const documentNumberOf = (sequenceNumber: bigint): string =>
  `INV-${sequenceNumber.toString().padStart(6, '0')}`;

/**
 * The kind of the invoice, or null when the order does not say whether the seller was registered:
 * then none is issued, because either kind would be a guess.
 */
export const invoiceKindOf = (seller: Pick<SellerOrder, 'sellerRegistered'>): InvoiceKind | null =>
  seller.sellerRegistered === null
    ? null
    : seller.sellerRegistered
      ? 'tax-document'
      : 'plain-document';

/** One line, in minor units. */
export interface InvoiceLine {
  readonly orderLineId: Id<'OrderLine'>;
  /** From 1, in the order of the order's lines. */
  readonly position: number;
  readonly productName: string;
  readonly variantLabel: string | null;
  readonly quantity: number;
  readonly unit: bigint;
  /** The unit price times the quantity. */
  readonly amount: bigint;
  /** The discount that lowers the seller's sale. */
  readonly discount: bigint;
  readonly taxInclusive: boolean;
  readonly taxRateBps: number;
  readonly tax: bigint;
  /** The line less its discount, tax included. */
  readonly gross: bigint;
  /** The part of `gross` that the platform paid for the buyer. */
  readonly platformPaid: bigint;
}

export interface InvoiceAmounts {
  readonly lines: readonly InvoiceLine[];
  readonly gross: bigint;
  readonly tax: bigint;
  readonly platformPaid: bigint;
}

/** Who sold and who bought. PERSONAL DATA: sealed at rest, never logged, audited or put in an event. */
export interface InvoiceParties {
  readonly seller: {
    readonly legalName: string;
    readonly storeName: string;
    /** The Market's business identifier the way people write it. */
    readonly taxNumber: { readonly scheme: string; readonly number: string } | null;
  };
  /** Only on an invoice of an order at or above the Market's limit; null below it. */
  readonly buyerName: string | null;
}

/**
 * What an invoice needs that the order does not hold, read right after the payment: a product that is
 * renamed or an account that is erased before the invoice is issued changes nothing. PERSONAL DATA
 * (the name): sealed in the task, and gone from it once the task is closed.
 */
export interface InvoiceFacts {
  /** A line whose product had no name then is left out: issuing looks it up again. */
  readonly items: readonly {
    readonly orderLineId: Id<'OrderLine'>;
    readonly productName: string;
    readonly variantLabel: string | null;
  }[];
  /** Null when the order is below the Market's limit, or when no name was found. */
  readonly buyerName: string | null;
}

/** An issued invoice without the names, which are sealed. Never changes. */
export interface Invoice extends InvoiceAmounts {
  readonly id: Id<'Invoice'>;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly kind: InvoiceKind;
  readonly sequenceNumber: bigint;
  readonly documentNumber: string;
  readonly issuedAt: Temporal.Instant;
  /** The day of `issuedAt` in `zone`, the seller's own. */
  readonly issuedOn: Temporal.PlainDate;
  readonly zone: string;
  readonly currency: string;
  /** What the whole order was sold for (`soldFor`), and the total from which the law asks who bought. */
  readonly orderTotal: bigint;
  readonly buyerNamedFrom: bigint;
  readonly partiesSealed: string;
}

export type InvoiceProblem =
  /** A line has no product name to print. */
  | 'ordering.invoice.item-name-missing'
  /** The frozen amounts of the order do not add up to an invoice (or an old order lacks its tax). */
  | 'ordering.invoice.amounts-unusable';

/**
 * What the whole order was sold for: what the buyer paid and what the platform paid for the buyer,
 * where the order froze that this does not lower the sellers' sales. So the sum that decides about the
 * buyer's name is measured the same way as the totals on the invoices.
 */
export const soldFor = (order: Pick<OrderState, 'total' | 'lines' | 'platformDiscountTax'>) =>
  order.lines.reduce((sum, line) => sum + platformPaidOf(order, line), order.total.amount);

/**
 * The buyer is named when the whole order reaches the Market's limit, whichever seller's part this
 * invoice is for (tax adviser, answer 11).
 */
export const buyerIsNamed = (invoice: Pick<Invoice, 'orderTotal' | 'buyerNamedFrom'>): boolean =>
  invoice.orderTotal >= invoice.buyerNamedFrom;

/** The lines and sums of the invoice of `seller`, one of the seller orders of `order`. */
export function invoiceAmounts(
  order: OrderState,
  seller: SellerOrder,
  labelOf: (
    line: OrderLine,
  ) => { readonly productName: string; readonly variantLabel: string | null } | undefined,
): InvoiceAmounts | InvoiceProblem {
  const own = order.lines.filter((line) => line.sellerOrderId === seller.id);
  const lines: InvoiceLine[] = [];
  for (const line of own) {
    const label = labelOf(line);
    const productName = label?.productName.trim() ?? '';
    if (productName === '') return 'ordering.invoice.item-name-missing';
    // Never a guess: an order placed before its tax, or the rule of a discount that the platform
    // pays, was recorded has no invoice.
    if (
      line.taxAmount === null ||
      line.taxRateBps === null ||
      (line.discountPlatformShare > 0n && order.platformDiscountTax === undefined)
    ) {
      return 'ordering.invoice.amounts-unusable';
    }
    lines.push({
      ...amountsOf(order, line, line.taxAmount),
      position: lines.length + 1,
      productName,
      variantLabel: label?.variantLabel?.trim() || null,
      taxRateBps: line.taxRateBps,
    });
  }
  const sum = (pick: (line: InvoiceLine) => bigint) =>
    lines.reduce((n, line) => n + pick(line), 0n);
  const amounts: InvoiceAmounts = {
    lines,
    gross: sum((line) => line.gross),
    tax: sum((line) => line.tax),
    platformPaid: sum((line) => line.platformPaid),
  };
  const deliveryPaid =
    seller.shipping -
    seller.shippingDiscount +
    (seller.shippingTaxInclusive === false ? (seller.shippingTax ?? 0n) : 0n);
  const fits =
    lines.length > 0 &&
    // What the buyer paid for the goods is what the order charged for them.
    amounts.gross - amounts.platformPaid === seller.total - deliveryPaid &&
    lines.every((line) => line.tax <= line.gross && line.platformPaid <= line.gross) &&
    (invoiceKindOf(seller) === 'tax-document' || amounts.tax === 0n);
  return fits ? amounts : 'ordering.invoice.amounts-unusable';
}

// The order froze whether a discount that the platform pays lowers the seller's sale. Without the rule
// no line has such a discount, so either answer gives the same amount.
const taxableOf = (order: Pick<OrderState, 'platformDiscountTax'>, line: OrderLine): bigint =>
  taxableLineAmount(line, order.platformDiscountTax ?? 'does-not-reduce');

/** The part of the line's sale that the buyer did not pay. */
const platformPaidOf = (order: Pick<OrderState, 'platformDiscountTax'>, line: OrderLine): bigint =>
  taxableOf(order, line) - (line.lineAmount - line.discountAmount);

function amountsOf(order: OrderState, line: OrderLine, tax: bigint) {
  const taxable = taxableOf(order, line);
  return {
    orderLineId: line.id,
    quantity: line.quantity,
    unit: line.unitPrice.amount,
    amount: line.lineAmount,
    discount: line.lineAmount - taxable,
    taxInclusive: line.taxInclusive,
    tax,
    gross: taxable + (line.taxInclusive ? 0n : tax),
    platformPaid: platformPaidOf(order, line),
  };
}
