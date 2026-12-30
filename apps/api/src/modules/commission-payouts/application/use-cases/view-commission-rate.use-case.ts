import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import {
  viewSellerRate,
  type SellerRateView,
  type SellerSettingFailure,
} from '../seller-setting-flow';

export type { SellerRateView };

/** `commission-payouts.view-commission-rate`: an admin reads one seller's rate, its changes and the general one. */
export class ViewCommissionRate extends UseCase<
  { readonly sellerId: unknown },
  SellerRateView,
  SellerSettingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-commission-rate',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerId: unknown }) {
    return viewSellerRate(this.deps, context, input);
  }
}
