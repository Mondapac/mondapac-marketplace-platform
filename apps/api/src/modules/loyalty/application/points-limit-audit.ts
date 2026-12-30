import type { AuditEntry } from '@mondapac/shared-kernel';
import type { LimitDecision } from '../../../platform/dated-limits';
import { PointsLimitApproved, PointsLimitCancelled, PointsLimitChanged } from '../domain/audit';
import { POINTS_LIMITS, type PointsLimit } from '../domain/points-limits';

const isMoney = (setting: PointsLimit): boolean =>
  POINTS_LIMITS.some((limit) => limit.setting === setting && limit.unit === 'money');

/** The audit row of one decision on the points limits. */
export function pointsLimitEntry(
  { kind, version, inForce, stepUp }: LimitDecision<PointsLimit>,
  currency: string,
): AuditEntry {
  const { id, setting, amount, startsAt } = version;
  // An amount is money, or a whole number of points or basis points.
  const valueOf = (value: bigint) =>
    isMoney(setting)
      ? { money: { amount: value, currency }, number: null }
      : { money: null, number: Number(value) };
  const approved = { stepUpSessionId: stepUp.sessionId, stepUpVerifiedAt: stepUp.verifiedAt };
  const asked = { setting, ...valueOf(amount), startsAt };
  switch (kind) {
    case 'requested':
      return PointsLimitChanged.entry(id, {
        before: valueOf(inForce),
        after: { ...asked, needsApproval: version.needsApproval, reasonGiven: true, ...approved },
      });
    case 'approved':
      return PointsLimitApproved.entry(id, {
        before: valueOf(inForce),
        after: { ...asked, requestedBy: version.requestedBy, ...approved },
      });
    case 'cancelled':
      return PointsLimitCancelled.entry(id, {
        before: asked,
        after: { ...valueOf(inForce), reasonGiven: true, ...approved },
      });
  }
}
