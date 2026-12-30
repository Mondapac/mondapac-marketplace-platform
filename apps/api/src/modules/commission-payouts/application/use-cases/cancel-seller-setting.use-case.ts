import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT } from '../../contracts/permissions';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import {
  cancelSellerSetting,
  type SellerSettingFailure,
  type SellerSettingCancelInput,
  type SellerSettingCancelledRef,
} from '../seller-setting-flow';
import { PAYOUT_TERMS_SCOPE } from '../seller-setting-scope';

/** `commission-payouts.cancel-seller-setting`: an admin cancels a change before its start (protected key, bound code). */
export class CancelSellerSetting extends UseCase<
  SellerSettingCancelInput,
  SellerSettingCancelledRef,
  SellerSettingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.cancel-seller-setting',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerSettingCancelInput) {
    return cancelSellerSetting(this.deps, context, PAYOUT_TERMS_SCOPE, input);
  }
}
