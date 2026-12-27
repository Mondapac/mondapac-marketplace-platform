import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';
import { FEE_KINDS } from '../fee-charge';
import { TRANSFER_STATES } from '../transfer';

/**
 * A dispute of an order was recorded or its state changed (package 8a): opened, status or
 * deadline changed, funds withdrawn or reinstated, closed. Once per stored change, in the unit
 * that stores it; the aggregate version is the dispute's version. Ids only: no amount, reason or
 * status reaches the event. Subscribers read the dispute through `disputeOf`.
 */
export const DisputeChanged = defineEvent({
  type: 'payments.dispute-changed.v1',
  aggregateType: 'dispute',
  payload: {
    disputeId: eventField.id(),
    orderId: eventField.id(),
  },
});

/**
 * A transfer to a seller was settled or changed (package 6c): executed (by the send, a lookup or
 * the webhook), refused, abandoned, failed, or more of it reversed. Once per stored change after
 * the transfer was sent, in the unit that stores it; the aggregate version is the row's version.
 * Ids and the state only: no amount, account or key reaches the event. Subscribers read the state
 * through `transferByKey`.
 */
export const TransferChanged = defineEvent({
  type: 'payments.transfer-changed.v1',
  aggregateType: 'transfer-execution',
  payload: {
    transferExecutionId: eventField.id(),
    sellerId: eventField.id(),
    state: eventField.enumOf(TRANSFER_STATES),
  },
});

/**
 * A fee Stripe took was recorded (net revenue PR 1.3; payments.md 4.10): once per Stripe balance
 * transaction, in the unit that stores it, so always version 1. Ids and the kind only: no amount,
 * tax, currency or Stripe id. `reporting` reads the amounts through `orderFeeFacts`. A payment on
 * which Stripe took nothing has no event.
 */
export const FeeCharged = defineEvent({
  type: 'payments.fee-charged.v1',
  aggregateType: 'fee-charge',
  payload: {
    feeChargeId: eventField.id(),
    kind: eventField.enumOf(FEE_KINDS),
    orderId: eventField.id(),
    /** Set for a dispute fee only. */
    disputeId: eventField.optional(eventField.id()),
  },
});

/**
 * An admin asked for a reminder to a seller whose payout account is not finished (accounting 2.2).
 * Once per seller and day, in the unit that stores it, so always version 1. Ids only: whoever sends
 * the mail looks the Owner up at that moment.
 */
export const PayoutAccountReminderRequestedEvent = defineEvent({
  type: 'payments.payout-account-reminder-requested.v1',
  aggregateType: 'payout-account-reminder',
  payload: {
    reminderId: eventField.id(),
    sellerId: eventField.id(),
  },
});

/** Every event type payments publishes, registered with the event catalogue at boot. */
export const PAYMENTS_EVENTS: readonly EventDefinition[] = [
  DisputeChanged,
  TransferChanged,
  FeeCharged,
  PayoutAccountReminderRequestedEvent,
];
