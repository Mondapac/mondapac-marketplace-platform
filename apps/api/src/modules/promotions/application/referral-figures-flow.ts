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
    const unit = await deps.unitOfWork.run<ReferralFigures, never>(
      market,
      async () => {
        const [open, invited, credits, couponUses, held] = await Promise.all([
          switched.ok ? invitesOpen(deps, context, switched.value) : false,
          reader.countInvites(market, input.window),
          reader.sumCredits(market, input),
          reader.inviteCouponUses(market, input),
          switched.ok ? reader.countHeld(market) : 0,
        ]);
        return ok({ open, ...invited, credits, couponUses, held });
      },
      { readOnly: true },
    );
    return unit.ok ? unit : err({ code: 'promotions.unavailable' });
  });
}
