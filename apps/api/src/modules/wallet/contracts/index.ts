// Public contracts of the wallet module (ADR-0008): the facade interface, the permission keys and
// the audit actions and the step-up actions. Other modules may import only what this file exports, through ../index.ts.
export { WALLET_AUDIT_ACTIONS } from '../domain/audit';
export {
  AdminCreditGiven,
  AdminCreditTakenBack,
  CreditSettled,
  CreditTakenBack,
  PointsCreditGiven,
  WalletBooksMismatched,
  WalletLimitChanged,
} from '../domain/events';
export {
  WALLET_STATUS_REASONS,
  WALLET_STATUSES,
  type WalletStatus,
  type WalletStatusReason,
} from '../domain/wallet-status';
export {
  WALLET_LIMIT_NEWS,
  WALLET_LIMIT_SETTINGS,
  type WalletLimitNews,
  type WalletLimitSetting,
} from '../domain/wallet-limits';
export {
  WALLET_CREDIT_VIEW,
  WALLET_LIMITS_MANAGE,
  WALLET_PERMISSIONS,
  WALLET_SETTINGS_MANAGE,
  WALLET_SETTINGS_VIEW,
} from './permissions';
export { WALLET_SETTINGS_CHANGE_STEP_UP, WALLET_STEP_UP_ACTIONS } from './step-up';
export {
  WALLET_FACADE,
  type AdminCustomerCredits,
  type AdminCustomersWithCredit,
  type ClawBackCreditRequest,
  type ClawBackCreditResult,
  type CreditMovement,
  type CreditMovementKind,
  type CreditMovementsPage,
  type GrantCreditRequest,
  type GrantCreditResult,
  type HoldOwnCreditRequest,
  type HoldResult,
  type PlaceHoldRequest,
  type ReturnCreditRequest,
  type ReturnCreditResult,
  type SettleHoldRequest,
  type SettleOwnHoldRequest,
  type SpendableCredit,
  type WalletBalance,
  type WalletBalanceView,
  type WalletFacade,
  type WalletFailure,
} from './wallet.facade';
export {
  MAX_ADMIN_CREDIT_REPORT_IDS,
  MAX_ADMIN_CREDIT_REPORT_PAGE,
  MAX_POINTS_CREDIT_WINDOW_DAYS,
  POINTS_CREDIT_REASON,
  PROMOTION_CREDIT_REASON,
  WALLET_REPORTING_FACADE,
  type AdminCreditReportFailure,
  type AdminCreditReportPage,
  type AdminCreditReportRow,
  type AdminCreditReportWindow,
  type PointsCreditReportPage,
  type PointsCreditReportRow,
  type PointsCreditCost,
  type WalletReportingFacade,
} from './wallet-reporting.facade';
export {
  WALLET_MONEY_CHECK_FACADE,
  type CreditBookCheck,
  type CreditBookMismatch,
  type CreditBooksReport,
  type WalletMoneyCheckFacade,
} from './wallet-money-check.facade';
export {
  WALLET_SETTLEMENT_FACADE,
  type SettledCreditView,
  type TakenBackCreditView,
  type WalletSettlementFacade,
} from './wallet-settlement.facade';
export { WALLET_WORK_QUEUE_FACADE, type WalletWorkQueueFacade } from './wallet-work-queue.facade';
export {
  WALLET_MONTH_END_FACADE,
  type WalletMonthEndFacade,
  type CreditMonth,
} from './month-end.contract';
