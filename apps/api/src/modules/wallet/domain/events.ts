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

/** Every event type the wallet publishes, registered with the event catalogue at boot. */
export const WALLET_EVENTS: readonly EventDefinition[] = [AdminCreditGiven];
