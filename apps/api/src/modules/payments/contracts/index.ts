// Public contracts of the payments module (ADR-0008): the facade interface and its token.
// Other modules may import only what this file exports, through ../index.ts.
export { PAYMENTS_FACADE } from './payments.facade';
export {
  PAYMENTS_ACCOUNT_FOLLOW_UP_FACADE,
  type AccountFollowUp,
  type AccountFollowUpFailure,
  type PaymentsAccountFollowUpFacade,
} from './payments-account-follow-up.facade';
export {
  PAYMENTS_ACCOUNT_MATCH_FACADE,
  type PaymentsAccountMatchFacade,
  type PayoutAccountChange,
  type PayoutAccountMatch,
  type PayoutAccountMatchFailure,
} from './payments-account-match.facade';
export {
  PAYMENTS_TRANSFER_PERMIT_FACADE,
  type PaymentsTransferPermitFacade,
  type PermitTransferFailure,
  type PermitTransferRequest,
} from './payments-transfer-permit.facade';
export {
  MAX_MONEY_SUBJECTS,
  PAYMENTS_MONEY_CHECK_FACADE,
  type MoneyCheckAnswer,
  type MoneyCheckDay,
  type MoneyCheckNotRunReason,
  type MoneySubject,
  type MoneySubjectAnswer,
  type PaymentsMoneyCheckFacade,
} from './payments-money-check.facade';
export type {
  MoneyCheckName,
  MoneyDifference,
  MoneyDifferenceKind,
  MoneySide,
  MoneySubjectType,
} from '../domain/money-check';
export {
  FAILED_WEBHOOK_STALE_MINUTES,
  PAYMENTS_WORK_QUEUE_FACADE,
  type PaymentsWorkQueueFacade,
} from './payments-work-queue.facade';
export {
  MAX_PAYMENT_REPORT_ORDERS,
  PAYMENTS_REPORTING_FACADE,
  type OrderDisputeFacts,
  type OrderFeeCharge,
  type OrderFeeFacts,
  type PaymentsReportFailure,
  type PaymentsReportingFacade,
} from './payments-reporting.facade';
export {
  DisputeChanged,
  FeeCharged,
  PayoutAccountChangedEvent,
  PayoutAccountChangeReportedEvent,
  PayoutAccountReminderRequestedEvent,
  PayoutAccountReportNotedEvent,
  TransferChanged,
} from '../domain/events';
export type {
  AbandonTransferAnswer,
  CardComparisonFailure,
  CardComparisonRequest,
  CardMatch,
  Dispute,
  DisputeStatus,
  InstructTransferAnswer,
  InstructTransferRequest,
  PayoutReadiness,
  PaymentsFacade,
  PlatformBalanceResult,
  TransferByKeyResult,
  TransferOfResult,
  TransferRefusalCode,
  TransferState,
} from './payments.facade';
export { REPORT_NEWS, type ReportNews } from '../domain/payout-account-report';
export {
  PAYMENTS_CONNECTED_ACCOUNT_FOLLOW_UP,
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_CUSTOMER_PAYMENT_VIEW,
  PAYMENTS_PAYOUT_ACCOUNT_MANAGE,
  PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE,
  PAYMENTS_PAYOUT_ACCOUNT_VIEW,
  PAYMENTS_PERMISSIONS,
  PAYMENTS_STRIPE_EVENT_VIEW,
  PAYMENTS_TRANSFER_PERMIT_ABOVE_LIMIT,
} from './permissions';
