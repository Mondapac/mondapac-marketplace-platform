import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of reporting (dashboards v2, PR 5). Reading the dashboards needs the
// owners' keys (orders, the ledger's finance key); taking the figures out of the panel as a file
// is a key of its own, like every list export, and every export is audited. The files hold
// sums per Market day, or per courier, state, method or store: no customer, address or order.

/**
 * Download the marketplace's daily figures (GMV, refunds, order counts) for a range as a CSV or
 * XLSX file. Also needs `commission-payouts.settlement.view` and `ordering.order.view`. The
 * delivery cost report's file needs it too, beside {@link REPORTING_DELIVERY_REPORT_VIEW}. Not
 * protected; no default role lists it, so the Platform Administrator holds it and grants it.
 */
export const REPORTING_MARKETPLACE_REPORT_EXPORT = definePermission('reporting', {
  key: 'reporting.marketplace-report.export',
  scope: 'platform',
  protected: false,
});

/**
 * See the delivery cost report (PR 1.4): what courier deliveries brought in and cost the platform,
 * its page and the dashboard card. Protected, because the Viewer role is given every key ending in
 * `.view` that is not, and it must not see the platform's delivery profit and loss (owner decision
 * 2026-12-24). Only the Platform Administrator holds it, and only they can put it in another role.
 */
export const REPORTING_DELIVERY_REPORT_VIEW = definePermission('reporting', {
  key: 'reporting.delivery-report.view',
  scope: 'platform',
  protected: true,
});

/**
 * See Analytics > Tax (tax section PR 2.3): what Mondapac owes of its own tax, and the totals of what the
 * sellers owe of theirs; also its highlight on the dashboard. Protected, because it is Mondapac's own
 * tax position: only the Platform Administrator holds it and can put it in another role.
 */
export const REPORTING_TAX_REPORT_VIEW = definePermission('reporting', {
  key: 'reporting.tax-report.view',
  scope: 'platform',
  protected: true,
});

/** See the tax of each seller by name on that page. Also needs {@link REPORTING_TAX_REPORT_VIEW}. */
export const REPORTING_TAX_REPORT_SELLERS_VIEW = definePermission('reporting', {
  key: 'reporting.tax-report-sellers.view',
  scope: 'platform',
  protected: true,
});

/** Download what that page shows its holder as a CSV or XLSX file; every download is audited. */
export const REPORTING_TAX_REPORT_EXPORT = definePermission('reporting', {
  key: 'reporting.tax-report.export',
  scope: 'platform',
  protected: true,
});

/**
 * Download the shop's own daily figures (sales, orders, refunds, shipping) for a range as a CSV
 * or XLSX file. Also needs `ordering.seller-order.view`. A seller key; the Bookkeeper has it as
 * an addition of identity's role seed (seller panel upgrade 0.3).
 */
export const REPORTING_SELLER_REPORT_EXPORT = definePermission('reporting', {
  key: 'reporting.seller-report.export',
  scope: 'seller',
  protected: false,
});

/**
 * Set the shop's own monthly sales goal (dashboards v2 phase 2), shown against the month's sales
 * on the seller dashboard. A seller key; no default seller role lists it, so the Seller Owner
 * holds it and grants it to a role. Reading the goal needs `ordering.seller-order.view` only.
 */
export const REPORTING_SELLER_GOAL_MANAGE = definePermission('reporting', {
  key: 'reporting.seller-goal.manage',
  scope: 'seller',
  protected: false,
});

/**
 * See Accounting > Month end (accounting 3.2): the figures of the month end packages, what Mondapac owes
 * sellers and buyers among them. Protected: only the Platform Administrator can put it in another role.
 */
export const REPORTING_MONTH_END_VIEW = definePermission('reporting', {
  key: 'reporting.month-end.view',
  scope: 'platform',
  protected: true,
});

/** Ask for the package of a month. Also needs {@link REPORTING_MONTH_END_VIEW}. */
export const REPORTING_MONTH_END_CREATE = definePermission('reporting', {
  key: 'reporting.month-end.create',
  scope: 'platform',
  protected: true,
});

/** Download the files of a package; every download is audited. Also needs {@link REPORTING_MONTH_END_VIEW}. */
export const REPORTING_MONTH_END_DOWNLOAD = definePermission('reporting', {
  key: 'reporting.month-end.download',
  scope: 'platform',
  protected: true,
});

export const REPORTING_PERMISSIONS = declarePermissions('reporting', [
  REPORTING_DELIVERY_REPORT_VIEW,
  REPORTING_MARKETPLACE_REPORT_EXPORT,
  REPORTING_MONTH_END_CREATE,
  REPORTING_MONTH_END_DOWNLOAD,
  REPORTING_MONTH_END_VIEW,
  REPORTING_SELLER_GOAL_MANAGE,
  REPORTING_SELLER_REPORT_EXPORT,
  REPORTING_TAX_REPORT_EXPORT,
  REPORTING_TAX_REPORT_SELLERS_VIEW,
  REPORTING_TAX_REPORT_VIEW,
]);
