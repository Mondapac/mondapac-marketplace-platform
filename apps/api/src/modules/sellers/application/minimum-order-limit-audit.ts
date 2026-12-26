import type { AuditEntry } from '@mondapac/shared-kernel';
import type { LimitDecision } from '../../../platform/dated-limits';
import { MinimumOrderLimitCancelled, MinimumOrderLimitChanged } from '../domain/audit';
import type { MinimumOrderLimit } from '../domain/minimum-order';

/** The audit row of one decision on the highest minimum order. */
export function minimumOrderLimitEntry(
  { kind, version, inForce, stepUp }: LimitDecision<MinimumOrderLimit>,
  currency: string,
): AuditEntry {
  const { id, setting, amount, startsAt } = version;
  const approved = {
    reasonGiven: true,
    stepUpSessionId: stepUp.sessionId,
    stepUpVerifiedAt: stepUp.verifiedAt,
  };
  // None of these limits needs a second admin, so a change always has a start.
  if (startsAt === null || kind === 'approved')
    throw new Error('sellers.minimum-order-limit.no-start');
  const inForceNow = { amount: inForce, currency };
  const asked = { amount, currency };
  return kind === 'requested'
    ? MinimumOrderLimitChanged.entry(id, {
        before: { amount: inForceNow },
        after: { setting, amount: asked, startsAt, ...approved },
      })
    : MinimumOrderLimitCancelled.entry(id, {
        before: { setting, amount: asked, startsAt },
        after: { amount: inForceNow, ...approved },
      });
}
