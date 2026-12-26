import type { AuditEntry } from '@mondapac/shared-kernel';
import type { LimitDecision } from '../../../platform/dated-limits';
import {
  PromotionLimitApproved,
  PromotionLimitCancelled,
  PromotionLimitChanged,
} from '../domain/audit';
import { PROMOTION_LIMITS, type PromotionLimit } from '../domain/promotion-limits';

const isMoney = (setting: PromotionLimit): boolean =>
  PROMOTION_LIMITS.some((limit) => limit.setting === setting && limit.unit === 'money');

/** The audit row of one decision on the promotion limits. */
export function promotionLimitEntry(
  { kind, version, inForce, stepUp }: LimitDecision<PromotionLimit>,
  currency: string,
): AuditEntry {
  const { id, setting, amount, startsAt } = version;
  // An amount is money, or a whole number of days, friends or basis points.
  const valueOf = (value: bigint) =>
    isMoney(setting)
      ? { money: { amount: value, currency }, number: null }
      : { money: null, number: Number(value) };
  const approved = { stepUpSessionId: stepUp.sessionId, stepUpVerifiedAt: stepUp.verifiedAt };
  const asked = { setting, ...valueOf(amount), startsAt };
  switch (kind) {
    case 'requested':
      return PromotionLimitChanged.entry(id, {
        before: valueOf(inForce),
        after: { ...asked, needsApproval: version.needsApproval, reasonGiven: true, ...approved },
      });
    case 'approved':
      return PromotionLimitApproved.entry(id, {
        before: valueOf(inForce),
        after: { ...asked, requestedBy: version.requestedBy, ...approved },
      });
    case 'cancelled':
      return PromotionLimitCancelled.entry(id, {
        before: asked,
        after: { ...valueOf(inForce), reasonGiven: true, ...approved },
      });
  }
}
