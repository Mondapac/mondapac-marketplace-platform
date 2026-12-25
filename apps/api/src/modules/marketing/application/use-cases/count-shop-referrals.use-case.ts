import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { countShopReferrals, type ShopReferralCounts } from '../shop-referral-list-flow';

export type { ShopReferralCounts };

type Input = { readonly query?: unknown };

/** `marketing.count-shop-referrals`: how many shop referrals each tab of the list holds. */
export class CountShopReferrals extends UseCase<Input, ShopReferralCounts, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.count-shop-referrals',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return countShopReferrals(this.deps, context, input);
  }
}
