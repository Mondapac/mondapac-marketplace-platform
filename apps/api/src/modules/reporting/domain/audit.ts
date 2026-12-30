import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { DELIVERY_BREAKDOWNS } from './delivery-report-export';
import type { PeriodId } from './period';
import type { TaxPeriodId } from './tax-period';

// The audited actions of reporting (dashboards v2, PR 5), registered at boot with
// `registerAuditActions('reporting', REPORTING_AUDIT_ACTIONS)`: each export. A row names the
// range, the file format and how many rows left; never a figure of the file.

/** The audit target type of the marketplace's own exports; the target id names the report. */
export const MARKETPLACE_REPORT_TARGET = 'reporting.marketplace-report';

/** The audit target type of a seller's daily export; the target id is the seller. */
export const SELLER_REPORT_TARGET = 'reporting.seller-report';

/**
 * The range of an export: the preset or `custom`, and the instants it covers in the Market's zone
 * (the start of its first day, the start of the day after its last), with its count of days.
 */
/** An audit code is a lower-case word, so `7d` is written `last-7-days`. */
export const AUDIT_PERIOD = {
  today: 'today',
  '7d': 'last-7-days',
  '30d': 'last-30-days',
  month: 'month-to-date',
  custom: 'custom',
} as const satisfies Record<PeriodId | 'custom', string>;

const RANGE = {
  period: auditField.enumOf([
    'today',
    'last-7-days',
    'last-30-days',
    'month-to-date',
    'custom',
  ] as const),
  rangeStart: auditField.instant(),
  rangeEnd: auditField.instant(),
  days: auditField.integer(),
  format: auditField.enumOf(['csv', 'xlsx'] as const),
  rowCount: auditField.integer(),
};

/** An admin downloaded the marketplace's daily figures for a range. */
export const MarketplaceDailyExported = defineAuditAction({
  action: 'reporting.marketplace-daily.exported',
  targetType: MARKETPLACE_REPORT_TARGET,
  targetId: auditField.enumOf(['marketplace-daily'] as const),
  actors: ['authenticated'],
  after: RANGE,
});

/** An admin downloaded the delivery cost report for a range, by day, courier, state, method or store. */
export const DeliveryReportExported = defineAuditAction({
  action: 'reporting.delivery-report.exported',
  targetType: MARKETPLACE_REPORT_TARGET,
  targetId: auditField.enumOf(['delivery-costs'] as const),
  actors: ['authenticated'],
  after: { ...RANGE, breakdown: auditField.enumOf(DELIVERY_BREAKDOWNS) },
});

/**
 * An admin downloaded the Deliveries list: how many rows, chosen by hand or by the filter, and
 * whether its columns included the buyer (name and email) and the caller could see what the platform
 * pays. Never a value.
 */
export const DeliveriesExported = defineAuditAction({
  action: 'reporting.deliveries.exported',
  targetType: MARKETPLACE_REPORT_TARGET,
  targetId: auditField.enumOf(['deliveries'] as const),
  actors: ['authenticated'],
  after: {
    format: auditField.enumOf(['csv', 'xlsx'] as const),
    rowCount: auditField.integer(),
    selection: auditField.enumOf(['chosen-rows', 'filter'] as const),
    customers: auditField.boolean(),
    costs: auditField.boolean(),
  },
});

/** The periods of the tax report, as an audit row names them. */
export const TAX_AUDIT_PERIOD = {
  quarter: 'quarter-to-date',
  'last-quarter': 'last-quarter',
  month: 'month-to-date',
  'last-month': 'last-month',
  custom: 'custom',
} as const satisfies Record<TaxPeriodId | 'custom', string>;

const TAX_RANGE = {
  ...RANGE,
  period: auditField.enumOf([
    'quarter-to-date',
    'last-quarter',
    'month-to-date',
    'last-month',
    'custom',
  ] as const),
};

/** An admin downloaded Mondapac's own tax for a range. */
export const OwnTaxReportExported = defineAuditAction({
  action: 'reporting.own-tax-report.exported',
  targetType: MARKETPLACE_REPORT_TARGET,
  targetId: auditField.enumOf(['own-tax'] as const),
  actors: ['authenticated'],
  after: TAX_RANGE,
});

/** An admin downloaded the sellers' tax for a range: the rows chosen by hand, or by the filter. */
export const SellerTaxReportExported = defineAuditAction({
  action: 'reporting.seller-tax-report.exported',
  targetType: MARKETPLACE_REPORT_TARGET,
  targetId: auditField.enumOf(['seller-tax'] as const),
  actors: ['authenticated'],
  after: { ...TAX_RANGE, selection: auditField.enumOf(['chosen-rows', 'filter'] as const) },
});

/** A seller's team member (or an admin in Login as Seller) downloaded the shop's daily figures. */
export const SellerDailyExported = defineAuditAction({
  action: 'reporting.seller-daily.exported',
  targetType: SELLER_REPORT_TARGET,
  actors: ['authenticated'],
  after: RANGE,
});

/** The audit target type of a seller's monthly goal; the target id is the seller. */
export const SELLER_GOAL_TARGET = 'reporting.seller-goal';

/**
 * A seller's team member set the shop's goal for a month (never in Login as Seller): the
 * month (the instant its first day starts in the Market's zone), the goal before (null: none) and
 * after, and the new version.
 */
export const SellerMonthlyGoalChanged = defineAuditAction({
  action: 'reporting.seller-goal.changed',
  targetType: SELLER_GOAL_TARGET,
  actors: ['authenticated'],
  before: { goal: auditField.optional(auditField.money()) },
  after: {
    monthStart: auditField.instant(),
    goal: auditField.money(),
    version: auditField.integer(),
  },
});

/** The audit target type of a month end package; the target id is the request it came from. */
export const MONTH_END_TARGET = 'reporting.month-end-package';

/** An admin asked for the package of a month (accounting 3.2), named by the instant it starts. */
export const MonthEndPackageRequested = defineAuditAction({
  action: 'reporting.month-end-package.requested',
  targetType: MONTH_END_TARGET,
  actors: ['authenticated'],
  after: { monthStart: auditField.instant() },
});

/** An admin downloaded a version of the package of a month. Never a figure. */
export const MonthEndPackageDownloaded = defineAuditAction({
  action: 'reporting.month-end-package.downloaded',
  targetType: MONTH_END_TARGET,
  actors: ['authenticated'],
  after: { monthStart: auditField.instant(), version: auditField.integer() },
});

export const REPORTING_AUDIT_ACTIONS = [
  DeliveriesExported,
  DeliveryReportExported,
  MarketplaceDailyExported,
  MonthEndPackageDownloaded,
  MonthEndPackageRequested,
  OwnTaxReportExported,
  SellerDailyExported,
  SellerMonthlyGoalChanged,
  SellerTaxReportExported,
] as const;
