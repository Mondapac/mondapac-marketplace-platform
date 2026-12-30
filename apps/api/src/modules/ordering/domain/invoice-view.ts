import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { InvoiceKind, InvoiceParties } from './invoice';

// An issued invoice as its readers see it (tax 3.1).

/** One line of an invoice. */
export interface InvoiceLineView {
  readonly position: number;
  readonly productName: string;
  readonly variantLabel: string | null;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly amount: Money;
  /** The discount that lowers the price; zero without one. */
  readonly discount: Money;
  readonly taxInclusive: boolean;
  readonly taxRateBps: number;
  /** Null on a plain invoice, which shows no tax. */
  readonly tax: Money | null;
  readonly total: Money;
}

/** One line of the note of a refund: units of an invoice line. */
export interface AdjustmentNoteLineView {
  readonly position: number;
  readonly productName: string;
  readonly variantLabel: string | null;
  readonly quantity: number;
  readonly taxRateBps: number;
  /** Null on the note of a plain invoice, which shows no tax. */
  readonly tax: Money | null;
  /** How much the sale is lowered, tax included. */
  readonly total: Money;
}

/** The document of one refund, beside the invoice it lowers (tax 3.2). Its kind is the invoice's. */
export interface AdjustmentNoteView {
  readonly noteId: Id<'AdjustmentNote'>;
  readonly refundId: Id<'Refund'>;
  readonly documentNumber: string;
  readonly issuedAt: Temporal.Instant;
  /** The day on the note: the seller's own. */
  readonly issuedOn: Temporal.PlainDate;
  readonly lines: readonly AdjustmentNoteLineView[];
  readonly total: Money;
  readonly tax: Money | null;
  /** The part of `total` that the platform had paid for the buyer; zero without one. */
  readonly platformPaid: Money;
  /** What the buyer got back for the goods. */
  readonly buyerRefunded: Money;
  /** The delivery that the same refund gave back: the platform's supply, so not on this note. */
  readonly delivery: Money;
}

export interface InvoiceView {
  readonly invoiceId: Id<'Invoice'>;
  readonly kind: InvoiceKind;
  readonly documentNumber: string;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  /** The seller order's reference as people see it (`MP-7K3D-9QXA-2`). */
  readonly reference: string;
  readonly issuedAt: Temporal.Instant;
  /** The day on the invoice: the seller's own. */
  readonly issuedOn: Temporal.PlainDate;
  /** Null once the legal retention ended and the names were removed. PERSONAL DATA. */
  readonly seller:
    | InvoiceParties['seller']
    /** For an admin who may not see the business details of sellers. */
    | { readonly legalName: null; readonly storeName: string; readonly taxNumber: null }
    | null;
  /**
   * `not-needed`: the order is below the limit. `named`: with the name. `withheld`: the invoice names
   * the buyer, but this reader may not see it. `removed`: the legal retention ended.
   */
  readonly buyer:
    | { readonly state: 'named'; readonly name: string }
    | { readonly state: 'not-needed' | 'withheld' | 'removed'; readonly name: null };
  readonly lines: readonly InvoiceLineView[];
  /** The sum of the lines, tax included. */
  readonly total: Money;
  /** The tax in `total`; null on a plain invoice. */
  readonly tax: Money | null;
  /** The part of `total` that the platform paid for the buyer; zero without one. */
  readonly platformPaid: Money;
  /** What the buyer paid of `total`, by card or with store credit. */
  readonly buyerPaid: Money;
  /** What the buyer paid the platform for the delivery of this seller order: not on this invoice. */
  readonly delivery: Money;
  /** The documents of the refunds of this invoice, in the order of their numbers. */
  readonly notes: readonly AdjustmentNoteView[];
}
