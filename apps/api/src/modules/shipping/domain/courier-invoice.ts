import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { FleetCode } from './fleet';

// Courier invoices (delivery cost report, phase 3): what a fleet billed the platform for its
// deliveries. No payment, no seller ledger. Pure rules only.

/**
 * What a line of a fleet's invoice charges for. `delivery` is the trip itself; a fleet may also
 * charge for waiting, bringing goods back or a late cancel. `adjustment` is a correction either way
 * (every credit is one) and `other` is anything else: neither is ever checked for a repeat.
 */
export const COURIER_CHARGE_KINDS = [
  'delivery',
  'waiting',
  'return',
  'cancel',
  'adjustment',
  'other',
] as const;
export type CourierChargeKind = (typeof COURIER_CHARGE_KINDS)[number];

export const isCourierChargeKind = (value: unknown): value is CourierChargeKind =>
  typeof value === 'string' && (COURIER_CHARGE_KINDS as readonly string[]).includes(value);

/** The order of day, month and year in a file's dates. The admin says it; it is never guessed. */
export const INVOICE_DATE_FORMATS = ['ymd', 'dmy', 'mdy'] as const;
export type InvoiceDateFormat = (typeof INVOICE_DATE_FORMATS)[number];

/** One of the fleet's own words for a charge and the kind an admin gave it. `''` is a blank cell. */
export interface KindWord {
  readonly word: string;
  readonly kind: CourierChargeKind;
}

/** Which column of a file holds what, by its zero-based position. Null: the file has no such column. */
export interface CourierInvoiceMapping {
  readonly columns: {
    readonly amount: number;
    readonly courierReference: number | null;
    readonly orderReference: number | null;
    readonly kind: number | null;
    readonly date: number | null;
    /**
     * The file's own GST column. Needed when the amounts are without GST; it may be mapped when they
     * include it, and then says how much of each amount it is.
     */
    readonly gst: number | null;
  };
  /** Set exactly when `columns.date` is. */
  readonly dateFormat: InvoiceDateFormat | null;
  readonly amountsIncludeGst: boolean;
  /** The admin says the fleet charged no GST on this invoice; then the amounts include none. */
  readonly noGst: boolean;
  readonly kindWords: readonly KindWord[];
}

/** A remembered mapping: the next file of this fleet with the same header row starts from it. */
export interface CourierInvoiceLayout {
  readonly fleet: FleetCode;
  /** SHA-256 (64 lowercase hex digits) of the header row's names. */
  readonly fingerprint: string;
  readonly mapping: CourierInvoiceMapping;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
}

/**
 * What the check of a line found. `matched`: billed what the platform expected. `price-different`:
 * the delivery is right, the price is not (or the platform has no price to compare with).
 * `extra-charge`: a charge the platform did not expect, for a delivery it knows. `not-found`: no
 * such delivery of this fleet. `already-billed`: the same charge of the same delivery stands on an
 * earlier line or another invoice.
 */
export const INVOICE_LINE_RESULTS = [
  'matched',
  'price-different',
  'extra-charge',
  'not-found',
  'already-billed',
] as const;
export type InvoiceLineResult = (typeof INVOICE_LINE_RESULTS)[number];

/** `open`: being checked; `confirmed`: its accepted charges count; `voided`: kept, counts for nothing. */
export const INVOICE_STATUSES = ['open', 'confirmed', 'voided'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/**
 * `disputed`: the platform does not agree, the estimate stays and the line stays open after Confirm;
 * `closed`: such a dispute settled without paying the charge.
 */
export type InvoiceLineDecision = 'accepted' | 'disputed' | 'closed';

/** The kinds a delivery is charged for at most once; a correction or another charge may repeat. */
export const ONCE_PER_DELIVERY: readonly CourierChargeKind[] = [
  'delivery',
  'waiting',
  'return',
  'cancel',
];

/**
 * The GST of a whole invoice as an admin read it on the paper, for a file that did not state it. It
 * is never split over the lines: those stay unknown.
 */
export interface EnteredGst {
  /** Minor units of the invoice's currency; below zero on a credit note. */
  readonly minor: bigint;
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
  readonly reason: string;
}

/** What the lines say about GST: the sum of those that state it, and how much the others bill. */
export interface InvoiceLineGst {
  readonly knownMinor: bigint;
  readonly unknownCount: number;
  /** The charges and the credits (zero or less) among the lines that do not state it. */
  readonly unknownChargesMinor: bigint;
  readonly unknownCreditsMinor: bigint;
}

/** The GST of an invoice lies between these two: what is known, and less than all of the rest. */
export interface GstRange {
  readonly fromMinor: bigint;
  readonly toMinor: bigint;
}

export const gstRangeOf = (lines: InvoiceLineGst): GstRange => ({
  fromMinor: lines.knownMinor + lines.unknownCreditsMinor,
  toMinor: lines.knownMinor + lines.unknownChargesMinor,
});

/**
 * Whether an admin's GST can stand beside the lines: the known part, or that and less than what the
 * other lines bill. The invoice's total does not bound it, because a credit may hold no GST. No rate
 * is checked: what a fleet charged is on its paper.
 */
export function gstFitsLines(gstMinor: bigint, lines: InvoiceLineGst): boolean {
  const { fromMinor, toMinor } = gstRangeOf(lines);
  return gstMinor === lines.knownMinor || (gstMinor > fromMinor && gstMinor < toMinor);
}

export interface CourierInvoice {
  readonly id: Id<'CourierInvoice'>;
  readonly fleet: FleetCode;
  readonly number: string;
  /** The day on the invoice (`YYYY-MM-DD`). */
  readonly issuedOn: string;
  readonly status: InvoiceStatus;
  readonly currency: string;
  /** What an admin typed, what the lines sum to, and what the platform expected; GST included. */
  readonly totalMinor: bigint;
  readonly fileTotalMinor: bigint;
  readonly estimateMinor: bigint;
  /** Delivery charges the estimate covers, and those with no estimate to add. */
  readonly estimatedCount: number;
  readonly unknownEstimateCount: number;
  readonly lineCount: number;
  readonly undecidedCount: number;
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
  readonly amountsIncludedGst: boolean;
  /** The admin said the fleet charged no GST: every line has a GST of zero, a known one. */
  readonly noGst: boolean;
  /** Set only when an admin entered the GST from the paper. */
  readonly enteredGst: EnteredGst | null;
  readonly version: number;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
  /** Kept by a later void. */
  readonly confirmedAt: Temporal.Instant | null;
  readonly confirmedBy: Id<'Account'> | null;
  readonly voidedAt: Temporal.Instant | null;
  readonly voidedBy: Id<'Account'> | null;
  readonly voidReason: string | null;
}

export interface CourierInvoiceLine {
  readonly id: Id<'CourierInvoiceLine'>;
  readonly rowNumber: number;
  readonly courierReference: string | null;
  readonly orderReference: string | null;
  readonly kind: CourierChargeKind;
  readonly billedMinor: bigint;
  /** The GST in `billedMinor`; null when the file did not state it. Never worked out. */
  readonly gstMinor: bigint | null;
  readonly chargedOn: string | null;
  readonly result: InvoiceLineResult;
  readonly bookingId: Id<'CarrierBooking'> | null;
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly sellerOrderReference: string | null;
  /** What the platform expected; null when it expected nothing or does not know. */
  readonly estimateMinor: bigint | null;
  readonly decision: InvoiceLineDecision | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decidedBy: Id<'Account'> | null;
  /** The kind the file gave, once an admin named another one; null while it is the file's own. */
  readonly fileKind: CourierChargeKind | null;
}
