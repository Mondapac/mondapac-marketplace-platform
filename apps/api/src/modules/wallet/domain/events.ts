import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';
import { WALLET_LIMIT_NEWS, WALLET_LIMIT_SETTINGS } from './wallet-limits';

// The events the wallet publishes (Net revenue PR 1.2, condition R11). The catalogue snapshot
// (`test/contracts/event-catalogue.snapshot.json`) changes with every type here.

/**
 * An admin credit was given to a customer: granted at once, or approved by a second admin. Once per
 * request (the aggregate, version 1), in the unit that writes the journal. Its id only: no amount,
 * customer, admin, note or reason; a consumer reads it back through `WalletReportingFacade`. A
 * pending, rejected or expired request moved no money and publishes nothing. What is taken back of it
 * later has its own event, {@link AdminCreditTakenBack}.
 */
export const AdminCreditGiven = defineEvent({
  type: 'wallet.admin-credit-given.v1',
  aggregateType: 'admin-credit-request',
  payload: { creditId: eventField.id() },
});

/**
 * An admin credit, or a part of it, was taken back: at once, or when a second admin approved it. Once
 * per take-back (the aggregate, version 1), in the unit that writes its journal. The credit's id only; a
 * consumer reads the credit back through `WalletReportingFacade`, with all that was taken back so far.
 */
export const AdminCreditTakenBack = defineEvent({
  type: 'wallet.admin-credit-taken-back.v1',
  aggregateType: 'credit-take-back',
  payload: { creditId: eventField.id() },
});

/**
 * Store credit was taken back from a customer, whoever gave it (an admin or a promotion): at once, or
 * when a second admin approved it. Once per take-back (the aggregate, version 1), in the unit that
 * writes its journal. Its id only: a consumer reads it back through `WalletSettlementFacade.takenBack`.
 * Notifications tells the customer; promotions writes it on the credit it gave.
 */
export const CreditTakenBack = defineEvent({
  type: 'wallet.credit-taken-back.v1',
  aggregateType: 'credit-take-back',
  payload: { takeBackId: eventField.id() },
});

/**
 * A buyer got store credit for points: once per grant (the aggregate is its journal, version 1), in the
 * unit that writes the journal. Its id only; a consumer reads it back through `WalletReportingFacade`.
 * Nothing takes such a credit back; whoever builds that needs an event for it.
 */
export const PointsCreditGiven = defineEvent({
  type: 'wallet.points-credit-given.v1',
  aggregateType: 'wallet-journal',
  payload: { creditId: eventField.id() },
});

/**
 * All the store credit a customer had left was settled before their account is deleted: at once, or
 * when a second admin approved it. Once per settlement (the aggregate, version 1), in the unit that
 * empties the wallet. Its id only; notifications reads it back through `WalletSettlementFacade` and
 * tells the customer. A pending, rejected or expired request publishes nothing.
 */
export const CreditSettled = defineEvent({
  type: 'wallet.credit-settled.v1',
  aggregateType: 'credit-settlement',
  payload: { settlementId: eventField.id() },
});

/**
 * The daily check found places where the Market's wallet books disagree (marketing 3.1a2). How many
 * (at most 100, then "100 or more") and nothing else: never a customer, an account or an amount, which
 * are in the error log. Each run that finds something is its own aggregate (a fresh id, version 1).
 * Notifications turns it into one admin notice.
 */
export const WalletBooksMismatched = defineEvent({
  type: 'wallet.books-mismatched.v1',
  aggregateType: 'wallet-reconcile',
  payload: { mismatches: eventField.integer() },
});

/**
 * Something happened to a change of one of the wallet's numbers (commission, payouts and money settings,
 * PR 6): asked for, approved, cancelled or in force. Which number and what happened, never an amount, a
 * reason or an admin. The aggregate is the change. Notifications turns it into one admin notice.
 */
export const WalletLimitChanged = defineEvent({
  type: 'wallet.limit-changed.v1',
  aggregateType: 'wallet-limit-version',
  payload: {
    setting: eventField.enumOf(WALLET_LIMIT_SETTINGS),
    news: eventField.enumOf(WALLET_LIMIT_NEWS),
  },
});

/** Every event type the wallet publishes, registered with the event catalogue at boot. */
export const WALLET_EVENTS: readonly EventDefinition[] = [
  AdminCreditGiven,
  AdminCreditTakenBack,
  CreditTakenBack,
  PointsCreditGiven,
  CreditSettled,
  WalletBooksMismatched,
  WalletLimitChanged,
];
