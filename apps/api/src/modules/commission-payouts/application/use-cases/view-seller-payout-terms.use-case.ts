import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_PAYOUT_TERMS_VIEW } from '../../contracts/permissions';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import {
  viewSellerPayoutTerms,
  type SellerSettingFailure,
  type SellerPayoutTermsView,
} from '../seller-setting-flow';

export type { SellerPayoutTermsView };

/** `commission-payouts.view-seller-payout-terms`: an admin reads one seller's payout terms (rule permission). */
export class ViewSellerPayoutTerms extends UseCase<
  { readonly sellerId: unknown },
  SellerPayoutTermsView,
  SellerSettingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-seller-payout-terms',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_TERMS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerId: unknown }) {
    return viewSellerPayoutTerms(this.deps, context, input);
  }
}
