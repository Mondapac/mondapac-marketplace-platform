import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type {
  DiscountCostFailure,
  DiscountCostRequest,
  ReferralFigures,
} from '../contracts/promotions-reporting.facade';
import { answered } from './coupon-figures-flow';
import { isDiscountCostRequest } from './discount-cost-request';
import { activeSettings } from './market-switch';
import type { ReferralFiguresReader } from './ports/referral-figures.reader';
import type { PromotionsDependencies } from './promotions-dependencies';
import { invitesOpen } from './referral-flow';

export interface ReferralFiguresDependencies extends PromotionsDependencies {
  readonly referralFigures: ReferralFiguresReader;
}

/** Reporting's read for the Referrals card. The past is told also while promotions are off. */
export async function referralFigures(
  deps: ReferralFiguresDependencies,
  context: CallContext,
  input: DiscountCostRequest,
): Promise<Result<ReferralFigures, DiscountCostFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  if (!isDiscountCostRequest(input)) return err({ code: 'validation.failed' });
  const { market } = context;
  const { referralFigures: reader } = deps;
  return answered('referral-figures', context, async () => {
    const switched = await activeSettings(deps, context);
    if (!switched.ok && switched.error.code !== 'promotions.disabled') {
      return err({ code: 'promotions.unavailable' });
    }
    const points = await deps.invitePoints.now(context);
    const unit = await deps.unitOfWork.run<ReferralFigures, never>(
      market,
      async () => {
        // One after the other: a read-only unit has no transaction, so reads at once would each take a
        // connection of their own.
        const open = switched.ok && (await invitesOpen(deps, context, switched.value, points));
        const invited = await reader.countInvites(market, input.window);
        const credits = await reader.sumCredits(market, input);
        const couponUses = await reader.inviteCouponUses(market, input);
        const held = switched.ok ? await reader.countHeld(market) : null;
        return ok({ open, ...invited, credits, couponUses, held });
      },
      { readOnly: true },
    );
    return unit.ok ? unit : err({ code: 'promotions.unavailable' });
  });
}
