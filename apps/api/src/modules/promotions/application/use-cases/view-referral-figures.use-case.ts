import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE, PROMOTIONS_REFERRAL_VIEW } from '../../contracts/permissions';
import type {
  DiscountCostFailure,
  DiscountCostRequest,
  ReferralFigures,
} from '../../contracts/promotions-reporting.facade';
import { referralFigures, type ReferralFiguresDependencies } from '../referral-figures-flow';

/**
 * `promotions.view-referral-figures` (marketing plan PR 3.10): the invites of friends in a window,
 * their first orders and rewards, and those held now, for Analytics > Marketing. The keys of
 * `promotions.sum-discount-cost` and `promotions.referral.view`, a platform admin acting as
 * themselves only.
 */
export class ViewReferralFigures extends UseCase<
  DiscountCostRequest,
  ReferralFigures,
  DiscountCostFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-referral-figures',
    rule: {
      kind: 'permissions',
      allOf: [
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
        PROMOTIONS_REFERRAL_VIEW.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReferralFiguresDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DiscountCostRequest,
  ): Promise<Result<ReferralFigures, DiscountCostFailure>> {
    return referralFigures(this.deps, context, input);
  }
}
