import type { AuditEntry } from '@mondapac/shared-kernel';
import type { LimitDecision } from '../../../platform/dated-limits';
import { DeliveryLimitCancelled, DeliveryLimitChanged } from '../domain/audit';
import type { DeliveryLimit } from '../domain/delivery-limits';

/** The audit row of one decision on the delivery limits. */
export function deliveryLimitEntry(
  { kind, version, inForce, stepUp }: LimitDecision<DeliveryLimit>,
  currency: string,
): AuditEntry {
  const { id, setting, amount, startsAt } = version;
  const approved = {
    reasonGiven: true,
    stepUpSessionId: stepUp.sessionId,
    stepUpVerifiedAt: stepUp.verifiedAt,
  };
  // None of these limits needs a second admin, so a change always has a start.
  if (startsAt === null || kind === 'approved') throw new Error('shipping.delivery-limit.no-start');
  const inForceNow = { amount: inForce, currency };
  const asked = { amount, currency };
  return kind === 'requested'
    ? DeliveryLimitChanged.entry(id, {
        before: { amount: inForceNow },
        after: { setting, amount: asked, startsAt, ...approved },
      })
    : DeliveryLimitCancelled.entry(id, {
        before: { setting, amount: asked, startsAt },
        after: { amount: inForceNow, ...approved },
      });
}
