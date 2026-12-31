import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { CHANGE_KINDS } from './payout-change';
import { REPORT_CHANNELS, REPORT_RESOLUTIONS } from './payout-account-report';
import { STRIPE_EVENT_KINDS } from './stripe-event-list';
import { TRANSFER_PERMIT_REASONS } from './transfer-permit';

// The audited actions of payments' payout-account safety (Phase 5 package 3 leftovers),
// registered at boot with `registerAuditActions('payments', PAYMENTS_AUDIT_ACTIONS)`. Ids, kinds
// and instants only: never a bank detail, a Stripe id or a code.

/** The audit target type of a seller's connected account; the target id is the seller id. */
export const CONNECTED_ACCOUNT_TARGET = 'payments.connected-account';

/**
 * A change of the seller's payout destination was recorded (waiting period set or extended). By the
 * worker, or by the admin whose "Check now" found it.
 */
export const PayoutChangeRecorded = defineAuditAction({
  action: 'payments.payout-change.recorded',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['system', 'authenticated'],
  after: {
    changeId: auditField.id(),
    kind: auditField.enumOf(CHANGE_KINDS),
    coolingOffUntil: auditField.optional(auditField.instant()),
  },
});

/**
 * The Seller Owner proved who they are and asked for the payout page at Stripe, where the bank account
 * is entered. `accountCreated`: this request also had the seller's account made at Stripe
 * (two requests at the same time both say so: they made one account with one key). No Stripe id, no email.
 */
export const PayoutPageRequested = defineAuditAction({
  action: 'payments.payout-page.requested',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: { accountCreated: auditField.boolean() },
});

/** An admin asked Stripe to close a seller's account, with a code: kept before Stripe is asked. */
export const ConnectedAccountCloseRequested = defineAuditAction({
  action: 'payments.connected-account.close-requested',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: { accountNumber: auditField.integer() },
});

/** An admin closed a seller's account at Stripe (condition HP-3). */
export const ConnectedAccountClosed = defineAuditAction({
  action: 'payments.connected-account.closed',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: { accountNumber: auditField.integer() },
});

/** The Seller Owner started a new account in place of a closed one; the number is the new one's. */
export const ConnectedAccountReplaced = defineAuditAction({
  action: 'payments.connected-account.replaced',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: { accountNumber: auditField.integer() },
});

/** What a "Check now" that reached for Stripe ended in. */
export const ACCOUNT_CHECK_OUTCOMES = ['updated', 'superseded', 'unavailable'] as const;

/** An admin had a seller's account read from Stripe now (accounting 2.2). */
export const ConnectedAccountChecked = defineAuditAction({
  action: 'payments.connected-account.checked',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: { outcome: auditField.enumOf(ACCOUNT_CHECK_OUTCOMES) },
});

/** An admin asked for a reminder to the seller's Owner to finish the account (accounting 2.2). */
export const PayoutAccountReminderRequested = defineAuditAction({
  action: 'payments.payout-account-reminder.requested',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: { reminderId: auditField.id() },
});

/** The Seller Owner, or an admin for them, said a change of the payout account was not theirs. */
export const PayoutChangeReported = defineAuditAction({
  action: 'payments.payout-change.reported',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: {
    reportId: auditField.id(),
    changeId: auditField.id(),
    channel: auditField.enumOf(REPORT_CHANNELS),
  },
});

/** The Seller Owner took such a report back. It ends nothing by itself. */
export const PayoutChangeReportWithdrawn = defineAuditAction({
  action: 'payments.payout-change-report.withdrawn',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: { reportId: auditField.id(), changeId: auditField.id() },
});

/** An admin settled such a report. */
export const PayoutChangeReportResolved = defineAuditAction({
  action: 'payments.payout-change-report.resolved',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: {
    reportId: auditField.id(),
    changeId: auditField.id(),
    resolution: auditField.enumOf(REPORT_RESOLUTIONS),
  },
});

/** Stripe payouts of the account were set to manual for the waiting period. */
export const PayoutSchedulePaused = defineAuditAction({
  action: 'payments.payout-schedule.paused',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['system'],
  after: { changeId: auditField.id() },
});

/** Stripe payouts of the account went back to the Market's own schedule. */
export const PayoutScheduleResumed = defineAuditAction({
  action: 'payments.payout-schedule.resumed',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['system'],
  after: { changeId: auditField.id() },
});

/** Stripe did not take the write that pauses payouts: the account stays unpaused until it does. */
export const PayoutPauseFailed = defineAuditAction({
  action: 'payments.payout-pause.failed',
  targetType: CONNECTED_ACCOUNT_TARGET,
  actors: ['system'],
  after: {
    changeId: auditField.id(),
    reason: auditField.enumOf(['unavailable', 'rejected'] as const),
  },
});

/** The audit target type of a transfer execution; the target id is its id. */
export const TRANSFER_EXECUTION_TARGET = 'payments.transfer-execution';

/**
 * How the transfer was found to exist: the send's own answer, a lookup by key, the webhook, or the
 * nightly comparison with Stripe when the webhook never came.
 */
export const TRANSFER_PATHS = ['send', 'lookup', 'webhook', 'money-check'] as const;

/** Stripe created the transfer (package 6c). Ids only: no amount, account or key. */
export const TransferExecuted = defineAuditAction({
  action: 'payments.transfer.executed',
  targetType: TRANSFER_EXECUTION_TARGET,
  actors: ['system'],
  after: { sellerId: auditField.id(), path: auditField.enumOf(TRANSFER_PATHS) },
});

/** A transfer was found for a key that had been abandoned: the fence was breached (3.5). */
export const TransferFenceBreached = defineAuditAction({
  action: 'payments.transfer.fence-breached',
  targetType: TRANSFER_EXECUTION_TARGET,
  actors: ['system'],
  after: { sellerId: auditField.id(), path: auditField.enumOf(TRANSFER_PATHS) },
});

/** Stripe took back a part of a transfer, or more of it than was known. Ids only, no amount. */
export const TransferReversalRecorded = defineAuditAction({
  action: 'payments.transfer.reversal-recorded',
  targetType: TRANSFER_EXECUTION_TARGET,
  actors: ['system'],
  after: { sellerId: auditField.id(), path: auditField.enumOf(TRANSFER_PATHS) },
});

/** A key was abandoned: nothing was sent, or nothing was found past the lease. */
export const TransferAbandoned = defineAuditAction({
  action: 'payments.transfer.abandoned',
  targetType: TRANSFER_EXECUTION_TARGET,
  actors: ['system'],
  after: { sellerId: auditField.optional(auditField.id()) },
});

/** The audit target type of a permit for a transfer above the limit; the target id is its id. */
export const TRANSFER_PERMIT_TARGET = 'payments.transfer-permit';

/** An admin permitted one transfer above the Market's limit (accounting 0.4). */
export const TransferPermitGranted = defineAuditAction({
  action: 'payments.transfer-permit.granted',
  targetType: TRANSFER_PERMIT_TARGET,
  actors: ['authenticated'],
  after: {
    sellerId: auditField.id(),
    payoutId: auditField.id(),
    amount: auditField.money(),
    reason: auditField.enumOf(TRANSFER_PERMIT_REASONS),
  },
});

/**
 * The audit target type of a Stripe event run again; the target id is the rerun's own id, whose row
 * (`payments.stripe_event_reruns`) names the event: a Stripe id is not an id of ours.
 */
export const STRIPE_EVENT_RERUN_TARGET = 'payments.stripe-event-rerun';

/** An admin put a failed Stripe event back in the queue (accounting 1.5). */
export const StripeEventRerunRequested = defineAuditAction({
  action: 'payments.stripe-event.rerun',
  targetType: STRIPE_EVENT_RERUN_TARGET,
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(STRIPE_EVENT_KINDS),
    attemptsBefore: auditField.integer(),
  },
});

/** The target id is the review's own id, whose row (`payments.stripe_event_reviews`) has the note. */
export const STRIPE_EVENT_REVIEW_TARGET = 'payments.stripe-event-review';

/** An admin marked a refused card payment event as reviewed. The note itself is not in the log. */
export const StripeEventReviewed = defineAuditAction({
  action: 'payments.stripe-event.review',
  targetType: STRIPE_EVENT_REVIEW_TARGET,
  actors: ['authenticated'],
  after: { kind: auditField.enumOf(STRIPE_EVENT_KINDS) },
});

/** The audit target type of a customer's data an admin exported; the target id is the account id. */
export const CUSTOMER_ACCOUNT_TARGET = 'payments.customer-account';

const EXPORTED_AFTER = {
  format: auditField.enumOf(['csv', 'xlsx'] as const),
  rowCount: auditField.integer(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin exported one customer's payments from the customer page (phase 2b). Counts only. */
export const CustomerPaymentsExported = defineAuditAction({
  action: 'payments.customer-payments.exported',
  targetType: CUSTOMER_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: EXPORTED_AFTER,
});

/** An admin exported one customer's disputes from the customer page (phase 2b). Counts only. */
export const CustomerDisputesExported = defineAuditAction({
  action: 'payments.customer-disputes.exported',
  targetType: CUSTOMER_ACCOUNT_TARGET,
  actors: ['authenticated'],
  after: EXPORTED_AFTER,
});

export const PAYMENTS_AUDIT_ACTIONS = [
  PayoutChangeRecorded,
  PayoutPageRequested,
  ConnectedAccountChecked,
  ConnectedAccountCloseRequested,
  ConnectedAccountClosed,
  ConnectedAccountReplaced,
  PayoutAccountReminderRequested,
  PayoutChangeReported,
  PayoutChangeReportWithdrawn,
  PayoutChangeReportResolved,
  PayoutSchedulePaused,
  PayoutScheduleResumed,
  PayoutPauseFailed,
  TransferExecuted,
  TransferFenceBreached,
  TransferReversalRecorded,
  TransferAbandoned,
  TransferPermitGranted,
  StripeEventRerunRequested,
  StripeEventReviewed,
  CustomerPaymentsExported,
  CustomerDisputesExported,
] as const;
