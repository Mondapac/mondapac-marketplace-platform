import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

/**
 * A buyer's points were taken for a reward (marketing PR 6.3), which is made next: loyalty listens to
 * it itself. The aggregate is the redemption, version 1. Ids only: whose it is, is in the row.
 */
export const RewardRequested = defineEvent({
  type: 'loyalty.reward-requested.v1',
  aggregateType: 'redemption',
  payload: { redemptionId: eventField.id() },
});

/** Every event type loyalty publishes, registered with the event catalogue at boot. */
export const LOYALTY_EVENTS: readonly EventDefinition[] = [RewardRequested];
