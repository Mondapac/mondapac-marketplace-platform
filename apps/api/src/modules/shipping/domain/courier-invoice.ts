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
    /** Mapped only when `amountsIncludeGst` is false. */
    readonly gst: number | null;
  };
  /** Set exactly when `columns.date` is. */
  readonly dateFormat: InvoiceDateFormat | null;
  readonly amountsIncludeGst: boolean;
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
