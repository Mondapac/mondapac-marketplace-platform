import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { exportShopReferrals } from '../shop-referral-list-flow';

type Input = { readonly query?: unknown };

/** `marketing.export-shop-referrals`: the list as a CSV or XLSX file (at most 10,000 rows). */
export class ExportShopReferrals extends UseCase<Input, ExportFile, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.export-shop-referrals',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return exportShopReferrals(this.deps, context, input);
  }
}
