import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type {
  OrderSourcesWindow,
  ShopReferralFigures,
} from '../../contracts/marketing-report.facade';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import { referralSettings, type SellerReferralDependencies } from '../seller-referral-dependencies';

/**
 * `marketing.view-shop-referral-figures` (marketing plan PR 3.10): the shops that shops brought in a
 * window and those held now, for Analytics > Marketing, also while the Market's switch is off. Key
 * `marketing.seller-referral.view`, a platform admin acting as themselves only.
 */
export class ViewShopReferralFigures extends UseCase<
  OrderSourcesWindow,
  ShopReferralFigures,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-shop-referral-figures',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    window: OrderSourcesWindow,
  ): Promise<Result<ShopReferralFigures, AccessDenied>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { market } = context;
    const { referrals, unitOfWork } = this.deps;
    return unitOfWork.run<ShopReferralFigures, AccessDenied>(
      market,
      async () => {
        const [terms, counts, held] = await Promise.all([
          referrals.currentTerms(market),
          referrals.countIn(market, window),
          referrals.countHeld(market),
        ]);
        return ok({
          open: referralSettings(this.deps, context) !== null && terms?.open === true,
          goal:
            terms === null
              ? null
              : { amount: terms.goalMinor, currency: terms.currency, days: terms.goalDays },
          ...counts,
          held,
        });
      },
      { readOnly: true },
    );
  }
}
