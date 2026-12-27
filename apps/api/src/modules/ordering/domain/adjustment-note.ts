import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { Invoice } from './invoice';
import type { Refund } from './refund';

// The document of one refund of an invoiced seller order (tax 3.2; ADR-0073, note of 27 Dec 2026): how
// much of the seller's sale was taken back, and the tax in it. It follows its invoice: an adjustment
// note to a tax invoice, a refund note without tax to a plain one. The names and the products are those
// of the invoice. The delivery is the platform's own supply, so it is never in the sums. An invoice
// itself never changes.

/** The number as people read it. The CHECK `adjustment_notes_document_number_check` repeats it. */
export const adjustmentNumberOf = (sequenceNumber: bigint): string =>
  `ADJ-${sequenceNumber.toString().padStart(6, '0')}`;

/** The units of one invoice line that the refund took back, in minor units. */
export interface AdjustmentNoteLine {
  readonly orderLineId: Id<'OrderLine'>;
  readonly quantity: number;
  /** How much the sale is lowered, tax included. */
  readonly gross: bigint;
  readonly tax: bigint;
  /** The part of `gross` that the platform had paid for the buyer. */
  readonly platformPaid: bigint;
}

export interface AdjustmentNoteAmounts {
  readonly lines: readonly AdjustmentNoteLine[];
  readonly gross: bigint;
  readonly tax: bigint;
  readonly platformPaid: bigint;
  /** The delivery that the same refund gave back; not in the sums. */
  readonly delivery: bigint;
}

/** An issued note. Never changes. */
export interface AdjustmentNote extends AdjustmentNoteAmounts {
  readonly id: Id<'AdjustmentNote'>;
  readonly invoiceId: Id<'Invoice'>;
  readonly refundId: Id<'Refund'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
  readonly sequenceNumber: bigint;
  readonly documentNumber: string;
  readonly issuedAt: Temporal.Instant;
  /** The day of `issuedAt` in `zone`, the zone of the invoice. */
  readonly issuedOn: Temporal.PlainDate;
  readonly zone: string;
}

/** What `refund` takes back from `invoice`, or null when the two do not fit: nothing is guessed. */
export function adjustmentNoteAmounts(
  invoice: Pick<Invoice, 'kind' | 'lines' | 'sellerOrderId' | 'currency'>,
  refund: Pick<Refund, 'lines' | 'shipping' | 'state' | 'sellerOrderId' | 'currency'>,
): AdjustmentNoteAmounts | null {
  if (
    refund.state !== 'succeeded' ||
    refund.sellerOrderId !== invoice.sellerOrderId ||
    refund.currency !== invoice.currency ||
    refund.lines.length === 0
  ) {
    return null;
  }
  const lines: AdjustmentNoteLine[] = [];
  for (const { orderLineId, quantity, unitsBefore, gross, tax } of refund.lines) {
    const invoiced = invoice.lines.find((line) => line.orderLineId === orderLineId);
    if (invoiced === undefined || unitsBefore + quantity > invoiced.quantity) return null;
    // The platform's part comes back unit by unit, so that all units together give back all of it.
    const upTo = (units: number) =>
      (invoiced.platformPaid * BigInt(units)) / BigInt(invoiced.quantity);
    const platformPaid = upTo(unitsBefore + quantity) - upTo(unitsBefore);
    lines.push({ orderLineId, quantity, gross: gross + platformPaid, tax, platformPaid });
  }
  const positionOf = new Map(invoice.lines.map((line) => [line.orderLineId, line.position]));
  lines.sort((a, b) => positionOf.get(a.orderLineId)! - positionOf.get(b.orderLineId)!);
  const sum = (pick: (line: AdjustmentNoteLine) => bigint) =>
    lines.reduce((n, line) => n + pick(line), 0n);
  const tax = sum((line) => line.tax);
  const fits =
    lines.every((line) => line.tax <= line.gross) &&
    (invoice.kind === 'tax-document' || tax === 0n);
  if (!fits) return null;
  return {
    lines,
    gross: sum((line) => line.gross),
    tax,
    platformPaid: sum((line) => line.platformPaid),
    delivery: refund.shipping?.gross ?? 0n,
  };
}
