import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import { PROMOTIONS_COUPON_APPROVE_STEP_UP } from '../contracts/step-up';
import type { PromotionsFailure } from './failures';
import type { PromotionsDependencies } from './promotions-dependencies';
import { stepUpFailure } from './shared';

// The second admin of a gift, an apology coupon or a promotion above a limit. A new admin account works before
// anybody has looked at it, so one person could make the other of the two: both have to be admins for
// some days, the one who approves as a Platform Administrator. The code of the approval is for that
// one request and its amount.

/** Why this pair of admins cannot settle a request, or null. Read before the unit opens. */
export async function secondAdminRefusal(
  deps: Pick<PromotionsDependencies, 'settledAdmins'>,
  context: CallContext,
  approver: Id<'Account'>,
  requester: Id<'Account'>,
): Promise<PromotionsFailure | null> {
  const approvers = await deps.settledAdmins.approvers(context);
  if (approvers === null) return { code: 'promotions.unavailable' };
  if (!approvers.includes(approver)) return { code: 'promotions.approver-not-settled' };
  const settled = await deps.settledAdmins.isRequesterSettled(context, requester);
  if (settled === null) return { code: 'promotions.unavailable' };
  return settled ? null : { code: 'promotions.requester-not-settled' };
}

/** What a code for one request stands for: its id and the most it costs, both fixed when it was made. */
export const couponApprovalSubject = (
  kind: 'gift' | 'apology' | 'promotion',
  id: Id,
  valueMinor: bigint,
): string => `${kind}:${id}:${String(valueMinor)}`;

/** Spends the code given for this one request, in the unit that approves it. */
export async function spendCouponApprovalProof(
  deps: Pick<PromotionsDependencies, 'stepUp'>,
  context: CallContext,
  subject: string,
): Promise<Result<ConsumedStepUp, PromotionsFailure>> {
  const spent = await deps.stepUp.consume(context, PROMOTIONS_COUPON_APPROVE_STEP_UP, subject);
  if (spent.ok) return { ok: true, value: spent.value };
  const failure = stepUpFailure(spent.error);
  return {
    ok: false,
    error: failure.code === 'second-factor.required' ? { ...failure, subject } : failure,
  };
}
