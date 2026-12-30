import type { PeriodSelection, RangeField } from '../../dashboard/kpi-range.ts';

// `reporting/admin/tax-report`. Money is a decimal string of minor units of the body's `currency`.

export const TAX_REPORT_PERMISSION = 'reporting.tax-report.view';
export const TAX_REPORT_SELLERS_PERMISSION = 'reporting.tax-report-sellers.view';
export const TAX_REPORT_EXPORT_PERMISSION = 'reporting.tax-report.export';

export const TAX_REPORT_PATH = 'reporting/admin/tax-report';
export const OWN_TAX_EXPORT_PATH = 'reporting/admin/tax-report/export';
export const SELLER_TAX_PATH = 'reporting/admin/tax-report/sellers/list';
export const SELLER_TAX_EXPORT_PATH = 'reporting/admin/tax-report/sellers/export';

export const TAX_PERIODS = ['quarter', 'last-quarter', 'month', 'last-month'] as const;
export type TaxPeriod = (typeof TAX_PERIODS)[number];
export type TaxSelection = PeriodSelection<TaxPeriod>;

type History = 'complete' | 'running' | 'failed';
interface Range {
  readonly from: string;
  readonly to: string;
}

export const OWN_TAX_ROWS = ['commission', 'delivery', 'courier-invoices', 'fees'] as const;

export interface OwnTaxFigures {
  /** Null while not registered. */
  readonly since: string | null;
  /** The days that count, when they are not the whole period. */
  readonly counted: readonly Range[] | null;
  readonly rows: readonly {
    readonly id: (typeof OWN_TAX_ROWS)[number];
    /** Without tax; a cost is negative. Null whenever `tax` is. */
    readonly net: string | null;
    readonly tax: string | null;
    readonly waitsForAdviser: boolean;
    readonly missing: number;
    /** Costs whose GST is not claimed back: in `net` in full, and in `tax` as 0. */
    readonly notClaimed: number;
  }[];
  readonly totals: {
    /** Null: nothing of that side is known, which is not 0. */
    readonly collected: string | null;
    readonly paid: string | null;
    /** Negative: a refund is due. */
    readonly toPay: string | null;
  } | null;
  readonly incomplete: boolean;
  readonly waiting: number;
  readonly ordersWithUnknownFees: number;
  readonly feesInOtherCurrencies: number;
  /** Costs whose GST is not claimed back, taken in another currency: in no amount. */
  readonly notClaimedInOtherCurrencies: number;
  /** Charged on orders from while Mondapac was not registered; in no total. */
  readonly deliveryTaxWhileNotRegistered: string;
}

export interface OwnIncome {
  readonly days: Range;
  readonly income: string;
  readonly refunded: string;
  /** `refunded` is off `income` already. */
  readonly refundsTakenOff: boolean;
  readonly limit: string | null;
  readonly state: 'below' | 'near' | 'over' | null;
}

export interface OwnTax {
  readonly status: 'registered' | 'not-registered' | 'unknown';
  readonly history: History | null;
  /** While not registered only when the period still holds some. */
  readonly figures: OwnTaxFigures | null;
  readonly income: OwnIncome | null;
}

export type SellerTaxStatus = 'registered' | 'not-registered' | 'unknown';

export interface SellerTaxFigures {
  readonly sales: string;
  readonly taxable: string;
  readonly taxFree: string;
  readonly unregistered: string;
  readonly unrecorded: string;
  readonly tax: string;
  readonly refunds: string;
  readonly refundedTax: string;
  readonly netTax: string;
  readonly documents: number;
  readonly withoutTax: number;
  readonly known: 'complete' | 'partial' | 'unknown' | 'not-registered';
}

export interface SellerTaxRow extends SellerTaxFigures {
  readonly id: string;
  readonly sellerId: string;
  readonly name: string | null;
  readonly status: SellerTaxStatus;
}

export interface TaxReport {
  readonly period: Range & { readonly id: TaxPeriod | 'custom' };
  readonly currency: string;
  readonly today: string;
  readonly generatedAt: string;
  readonly own: OwnTax;
  readonly sellers: { readonly history: History; readonly totals: SellerTaxFigures | null };
}

export type TaxReportResult =
  | { readonly kind: 'ok'; readonly value: TaxReport }
  | { readonly kind: 'invalid'; readonly fields: readonly RangeField[] }
  | { readonly kind: 'denied' }
  | { readonly kind: 'error' };
