import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import {
  ADMIN_CREDIT_REASONS,
  ADMIN_CREDIT_REJECT_REASONS,
  APPROVAL_REASONS,
} from './admin-credit';
import {
  REFUND_OUTCOMES,
  SETTLEMENT_KINDS,
  SETTLEMENT_REJECT_REASONS,
  TAKE_BACK_REASONS,
} from './credit-settlement';
import { RETURN_REASONS } from './return-reasons';
import { WALLET_LIMIT_SETTINGS } from './wallet-limits';
import { WALLET_STATUS_REASONS, WALLET_STATUSES } from './wallet-status';

// The audited action of wallet (the Market switch), registered at boot with
// `registerAuditActions('wallet', WALLET_AUDIT_ACTIONS)`. An audit field holds no free text, so a
// reason is one of the closed codes of WALLET_STATUS_REASONS.

/** The audit target type of the wallet switch. */
export const WALLET_SETTINGS_TARGET = 'wallet.market-settings';

/**
 * An admin moved the Market's wallet to another state. `after` names the admin step-up proof the
 * change spent (issue #491; Hassan L3): the session that verified the code and when.
 */
export const WalletStatusChanged = defineAuditAction({
  action: 'wallet.market-status.changed',
  targetType: WALLET_SETTINGS_TARGET,
  targetId: auditField.enumOf(['wallet-settings'] as const),
  actors: ['authenticated'],
  before: {
    status: auditField.enumOf(WALLET_STATUSES),
    reason: auditField.optional(auditField.enumOf(WALLET_STATUS_REASONS)),
  },
  after: {
    status: auditField.enumOf(WALLET_STATUSES),
    reason: auditField.optional(auditField.enumOf(WALLET_STATUS_REASONS)),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/**
 * A reviewer rejected, or its author withdrew, a switch of the Market's wallet in Admin Inbox ›
 * System requests, and the state before came back (no step-up of its own: the decision spent the
 * reviewer's for a high-risk request). `requestId` names the System request.
 */
export const WalletStatusReverted = defineAuditAction({
  action: 'wallet.market-status.reverted',
  targetType: WALLET_SETTINGS_TARGET,
  targetId: auditField.enumOf(['wallet-settings'] as const),
  actors: ['authenticated'],
  before: {
    status: auditField.enumOf(WALLET_STATUSES),
    reason: auditField.optional(auditField.enumOf(WALLET_STATUS_REASONS)),
  },
  after: {
    status: auditField.enumOf(WALLET_STATUSES),
    reason: auditField.optional(auditField.enumOf(WALLET_STATUS_REASONS)),
    requestId: auditField.id(),
  },
});

/** The audit target type of an admin credit issue or request (package 2a); the target id is its id. */
export const ADMIN_CREDIT_TARGET = 'wallet.admin-credit-request';

const stepUp = { stepUpSessionId: auditField.id(), stepUpVerifiedAt: auditField.instant() };
const issue = {
  customerAccountId: auditField.id(),
  amount: auditField.money(),
  reasonCode: auditField.enumOf(ADMIN_CREDIT_REASONS),
};

/** An admin issued credit within both caps: granted at once, with the journal it wrote. */
export const AdminCreditIssued = defineAuditAction({
  action: 'wallet.admin-credit.issued',
  targetType: ADMIN_CREDIT_TARGET,
  actors: ['authenticated'],
  after: {
    ...issue,
    status: auditField.enumOf(['granted'] as const),
    journalId: auditField.id(),
    ...stepUp,
  },
});

/** An admin asked for credit above a cap: a pending request for a second admin. */
export const AdminCreditRequested = defineAuditAction({
  action: 'wallet.admin-credit.requested',
  targetType: ADMIN_CREDIT_TARGET,
  actors: ['authenticated'],
  after: {
    ...issue,
    status: auditField.enumOf(['pending'] as const),
    approvalReason: auditField.enumOf(APPROVAL_REASONS),
    expiresAt: auditField.instant(),
    ...stepUp,
  },
});

/** A second admin approved a pending request and the credit was granted. */
export const AdminCreditApproved = defineAuditAction({
  action: 'wallet.admin-credit.approved',
  targetType: ADMIN_CREDIT_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['pending'] as const) },
  after: {
    status: auditField.enumOf(['approved'] as const),
    requestedBy: auditField.id(),
    customerAccountId: auditField.id(),
    amount: auditField.money(),
    journalId: auditField.id(),
    ...stepUp,
  },
});

/** A second admin rejected a pending request; no money moved. */
export const AdminCreditRejected = defineAuditAction({
  action: 'wallet.admin-credit.rejected',
  targetType: ADMIN_CREDIT_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['pending'] as const) },
  after: {
    status: auditField.enumOf(['rejected'] as const),
    requestedBy: auditField.id(),
    reasonCode: auditField.enumOf(ADMIN_CREDIT_REJECT_REASONS),
    ...stepUp,
  },
});

/** Nobody decided a pending request in time; the worker's sweep expired it. No money moved. */
export const AdminCreditExpired = defineAuditAction({
  action: 'wallet.admin-credit.expired',
  targetType: ADMIN_CREDIT_TARGET,
  actors: ['system'],
  before: { status: auditField.enumOf(['pending'] as const) },
  after: { status: auditField.enumOf(['expired'] as const), requestedBy: auditField.id() },
});

/**
 * An admin took back a wrong credit, or a part of it, within the caps; the credit itself stays as it
 * was given. Above a cap the actions of a settlement say it, with the kind `take-back`.
 */
export const AdminCreditTakenBack = defineAuditAction({
  action: 'wallet.admin-credit.taken-back',
  targetType: ADMIN_CREDIT_TARGET,
  actors: ['authenticated'],
  after: {
    takeBackId: auditField.id(),
    customerAccountId: auditField.id(),
    amount: auditField.money(),
    reasonCode: auditField.enumOf(TAKE_BACK_REASONS),
    ...stepUp,
  },
});

/** The audit target type of store credit that a promotion gave; the target id is its grant journal's. */
export const PROMOTION_CREDIT_TARGET = 'wallet.promotion-credit';

/** The same of a credit that a promotion gave: cashback, or an invite reward. */
export const PromotionCreditTakenBack = defineAuditAction({
  action: 'wallet.promotion-credit.taken-back',
  targetType: PROMOTION_CREDIT_TARGET,
  actors: ['authenticated'],
  after: {
    takeBackId: auditField.id(),
    customerAccountId: auditField.id(),
    amount: auditField.money(),
    reasonCode: auditField.enumOf(TAKE_BACK_REASONS),
    ...stepUp,
  },
});

/** The audit target type of the credit an order spent; the target id is its hold's. */
export const ORDER_CREDIT_TARGET = 'wallet.order-credit';

/**
 * The credit an order spent went back to the customer, wholly or in part (marketing 3.1a).
 * `expired` is the part whose lots had expired: it did not come back.
 */
export const OrderCreditReturned = defineAuditAction({
  action: 'wallet.order-credit.returned',
  targetType: ORDER_CREDIT_TARGET,
  actors: ['system'],
  after: {
    orderId: auditField.id(),
    journalId: auditField.id(),
    amount: auditField.money(),
    expired: auditField.optional(auditField.money()),
    reasonCode: auditField.enumOf(RETURN_REASONS),
  },
});

/** The audit target type of a settlement of a customer's credit; the target id is its id. */
export const CREDIT_SETTLEMENT_TARGET = 'wallet.credit-settlement';

/**
 * An admin settled all the credit a customer had left, with the customer's agreement. The ticket
 * and the payment reference stay on the settlement: an audit field holds no free text. A part of
 * zero is left out.
 */
const settledParts = {
  customerAccountId: auditField.id(),
  promo: auditField.optional(auditField.money()),
  refund: auditField.optional(auditField.money()),
  refundOutcome: auditField.optional(auditField.enumOf(REFUND_OUTCOMES)),
};
export const CustomerCreditSettled = defineAuditAction({
  action: 'wallet.customer-credit.settled',
  targetType: CREDIT_SETTLEMENT_TARGET,
  actors: ['authenticated'],
  after: { ...settledParts, ...stepUp },
});

/**
 * What a request takes: a settlement, or credit an admin or a promotion gave, which it then names
 * with the reason. Rows from before the take-backs have none of these.
 */
const requestKind = { kind: auditField.optional(auditField.enumOf(SETTLEMENT_KINDS)) };
const requested = {
  ...requestKind,
  creditRequestId: auditField.optional(auditField.id()),
  grantJournalId: auditField.optional(auditField.id()),
  takeBackReason: auditField.optional(auditField.enumOf(TAKE_BACK_REASONS)),
  ...settledParts,
};

/** An admin asked for more than the caps allow; a second admin decides. Nothing moved. */
export const CreditSettlementRequested = defineAuditAction({
  action: 'wallet.credit-settlement.requested',
  targetType: CREDIT_SETTLEMENT_TARGET,
  actors: ['authenticated'],
  after: {
    status: auditField.enumOf(['pending'] as const),
    ...requested,
    approvalReason: auditField.enumOf(APPROVAL_REASONS),
    expiresAt: auditField.instant(),
    ...stepUp,
  },
});

/** A second admin approved a pending request, and it was carried out. */
export const CreditSettlementApproved = defineAuditAction({
  action: 'wallet.credit-settlement.approved',
  targetType: CREDIT_SETTLEMENT_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['pending'] as const) },
  after: {
    status: auditField.enumOf(['approved'] as const),
    requestedBy: auditField.id(),
    ...requested,
    ...stepUp,
  },
});

/** A second admin rejected a pending request; the customer keeps the credit. */
export const CreditSettlementRejected = defineAuditAction({
  action: 'wallet.credit-settlement.rejected',
  targetType: CREDIT_SETTLEMENT_TARGET,
  actors: ['authenticated'],
  before: { status: auditField.enumOf(['pending'] as const) },
  after: {
    status: auditField.enumOf(['rejected'] as const),
    ...requestKind,
    requestedBy: auditField.id(),
    reasonCode: auditField.enumOf(SETTLEMENT_REJECT_REASONS),
    ...stepUp,
  },
});

/** Nobody decided a pending request in time; the worker's sweep expired it. */
export const CreditSettlementExpired = defineAuditAction({
  action: 'wallet.credit-settlement.expired',
  targetType: CREDIT_SETTLEMENT_TARGET,
  actors: ['system'],
  before: { status: auditField.enumOf(['pending'] as const) },
  after: {
    status: auditField.enumOf(['expired'] as const),
    ...requestKind,
    requestedBy: auditField.id(),
  },
});

/** The audit target type of a change of one of the wallet's numbers; the target id is the change's. */
export const WALLET_LIMIT_TARGET = 'wallet.limit-version';

/** Minor units of the Market currency, days or months, by setting. The reason's text stays on the row. */
const limitBefore = {
  setting: auditField.enumOf(WALLET_LIMIT_SETTINGS),
  amount: auditField.integer(),
};
const limitAfter = {
  amount: auditField.integer(),
  startsAt: auditField.optional(auditField.instant()),
  reasonGiven: auditField.boolean(),
  ...stepUp,
};

/** An admin asked for another number; no start yet when a second admin has to approve it. */
export const WalletLimitRequested = defineAuditAction({
  action: 'wallet.limit.requested',
  targetType: WALLET_LIMIT_TARGET,
  actors: ['authenticated'],
  before: limitBefore,
  after: { ...limitAfter, needsApproval: auditField.boolean() },
});

/** A second admin approved a higher cap of the credit an admin gives; it starts after the wait. */
export const WalletLimitApproved = defineAuditAction({
  action: 'wallet.limit.approved',
  targetType: WALLET_LIMIT_TARGET,
  actors: ['authenticated'],
  before: limitBefore,
  after: {
    amount: auditField.integer(),
    startsAt: auditField.optional(auditField.instant()),
    requestedBy: auditField.id(),
    ...stepUp,
  },
});

/** An admin cancelled a change before its start; `after` holds the number that stays. */
export const WalletLimitCancelled = defineAuditAction({
  action: 'wallet.limit.cancelled',
  targetType: WALLET_LIMIT_TARGET,
  actors: ['authenticated'],
  before: { ...limitBefore, startsAt: auditField.optional(auditField.instant()) },
  after: { amount: auditField.integer(), reasonGiven: auditField.boolean(), ...stepUp },
});

export const WALLET_AUDIT_ACTIONS = [
  WalletStatusChanged,
  WalletStatusReverted,
  AdminCreditIssued,
  AdminCreditRequested,
  AdminCreditApproved,
  AdminCreditRejected,
  AdminCreditExpired,
  AdminCreditTakenBack,
  PromotionCreditTakenBack,
  OrderCreditReturned,
  CustomerCreditSettled,
  CreditSettlementRequested,
  CreditSettlementApproved,
  CreditSettlementRejected,
  CreditSettlementExpired,
  WalletLimitRequested,
  WalletLimitApproved,
  WalletLimitCancelled,
] as const;
