import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

// The events the wallet publishes (Net revenue PR 1.2, condition R11). The catalogue snapshot
// (`test/contracts/event-catalogue.snapshot.json`) changes with every type here.

/**
 * An admin credit was given to a customer: granted at once, or approved by a second admin. Once per
 * request (the aggregate, version 1), in the unit that writes the journal. Its id only: no amount,
 * customer, admin, note or reason; a consumer reads it back through `WalletReportingFacade`. A
 * pending, rejected or expired request moved no money and publishes nothing, and an admin credit
 * once given is never failed or taken back.
 */
export const AdminCreditGiven = defineEvent({
  type: 'wallet.admin-credit-given.v1',
  aggregateType: 'admin-credit-request',
  payload: { creditId: eventField.id() },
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

/** Every event type the wallet publishes, registered with the event catalogue at boot. */
export const WALLET_EVENTS: readonly EventDefinition[] = [
  AdminCreditGiven,
  PointsCreditGiven,
  WalletBooksMismatched,
];
