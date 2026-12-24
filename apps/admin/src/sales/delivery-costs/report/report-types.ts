import type { KpiDelta } from '../../../dashboard/kpi-types.ts';

// The body of GET reporting/admin/delivery-report. Every amount is a string of minor units (GST
// included) in the one `currency` of the body. A code this panel does not know yet is shown under
// a general name, never dropped, so the rows keep adding up.

/** The key of the report; protected, so not part of the Viewer role. */
export const REPORT_PERMISSION = 'reporting.delivery-report.view';
/** The file needs this key as well. */
export const REPORT_EXPORT_PERMISSION = 'reporting.marketplace-report.export';

export const REPORT_PATH = 'reporting/admin/delivery-report';
export const REPORT_EXPORT_PATH = 'reporting/admin/delivery-report/export';

export const BREAKDOWNS = ['courier', 'state', 'method', 'store'] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];
export const isBreakdown = (value: string): value is Breakdown =>
  (BREAKDOWNS as readonly string[]).includes(value);

export interface RowFigures {
  readonly deliveries: number;
  readonly buyersPaid: string;
  readonly freeDelivery: string;
  readonly courierCost: string;
  /** Null when there is no delivery to divide by. */
  readonly averageCost: string | null;
  readonly result: string;
}

export interface KeyedRow extends RowFigures {
  /** The fleet, state or method; null when it is not known. */
  readonly key: string | null;
}

export interface StoreRow extends RowFigures {
  readonly sellerId: string;
  /** Seller text; null when the name could not be read. */
  readonly storeName: string | null;
}

export interface LossRow {
  readonly orderId: string;
  readonly sellerOrderId: string;
  /** Null without the orders key. */
  readonly reference: string | null;
  readonly sellerId: string;
  /** Seller text; null when the name could not be read. */
  readonly storeName: string | null;
  readonly paidDay: string;
  readonly reasons: readonly string[];
  readonly buyerPaid: string;
  readonly courierCost: string;
  readonly result: string;
}

interface DayRange {
  readonly from: string;
  readonly to: string;
}

export interface DeliveryReport {
  readonly generatedAt: string;
  readonly period: {
    readonly id: string;
    readonly current: DayRange;
    readonly previous: DayRange;
    readonly days: number;
  };
  readonly currency: string;
  readonly totals: RowFigures & {
    readonly price: string;
    readonly refunded: string;
    readonly courierPrice: string;
    readonly fees: string;
    readonly creditedByMistake: string;
    readonly freeDeliveries: number;
    readonly resultWithoutFreeDelivery: string;
    /** Adjustments and replaced couriers on confirmed invoices; negative is money back. */
    readonly otherInvoiceCharges: string;
    /** Of `deliveries`: the cost comes from a confirmed courier invoice, or is still an estimate. */
    readonly confirmedDeliveries: number;
    readonly estimatedDeliveries: number;
  };
  readonly previous: RowFigures;
  readonly changes: Readonly<
    Record<'deliveries' | 'buyersPaid' | 'courierCost' | 'freeDelivery', KpiDelta>
  >;
  /** Deliveries that are in no amount. */
  readonly notInResult: {
    readonly waiting: number;
    readonly unknown: number;
    readonly notRecorded: number;
    readonly notCounted: number;
  };
  /** Charges in dispute on confirmed courier invoices, in no amount. */
  readonly billedNotCounted: { readonly charges: number; readonly amount: string };
  /** Whether the older deliveries are all in, and the first day that is complete. */
  readonly history: { readonly finished: boolean; readonly completeFrom: string | null };
  readonly daily: readonly {
    readonly day: string;
    readonly deliveries: number;
    readonly buyersPaid: string;
    readonly courierCost: string;
    readonly result: string;
  }[];
  readonly bridge: readonly { readonly row: string; readonly amount: string }[];
  readonly breakdowns: {
    readonly courier: readonly KeyedRow[];
    readonly state: readonly KeyedRow[];
    readonly method: readonly KeyedRow[];
    readonly stores: readonly StoreRow[];
    readonly otherStores: (RowFigures & { readonly stores: number }) | null;
  };
  readonly freeDelivery: readonly {
    readonly reason: string;
    readonly deliveries: number;
    readonly amount: string;
  }[];
  readonly biggestLosses: readonly LossRow[];
}

/** What the report read answered; `null` when the session may not see the report after all. */
export type ReportResult =
  | { readonly kind: 'ok'; readonly value: DeliveryReport }
  | { readonly kind: 'invalid'; readonly fields: readonly { path: string; code: string }[] }
  | { readonly kind: 'error' }
  | null;

export type ReportSource = ReportResult | Promise<ReportResult>;
