import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { SHOP_REFERRAL_SORTS } from '../ports/seller-referral.repository';
import {
  SHOP_REFERRAL_EXPORT_COLUMNS,
  SHOP_REFERRAL_VIEWS,
  listShopReferralPage,
  type ShopReferralPage,
  type ShopReferralRow,
} from '../shop-referral-list-flow';

export { SHOP_REFERRAL_EXPORT_COLUMNS, SHOP_REFERRAL_SORTS, SHOP_REFERRAL_VIEWS };
export type { ShopReferralPage, ShopReferralRow };

type Input = { readonly query?: unknown };

/** `marketing.list-shop-referrals`: one page of the admin's super list of shop referrals. */
export class ListShopReferrals extends UseCase<Input, ShopReferralPage, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.list-shop-referrals',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return listShopReferralPage(this.deps, context, input);
  }
}
