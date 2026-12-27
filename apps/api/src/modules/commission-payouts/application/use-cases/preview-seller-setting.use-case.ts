import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT } from '../../contracts/permissions';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import {
  previewSellerSetting,
  type SellerSettingFailure,
  type SellerSettingChangeInput,
  type SellerSettingPreview,
} from '../seller-setting-flow';
import { PAYOUT_TERMS_SCOPE } from '../seller-setting-scope';

export type { SellerSettingPreview };

/** `commission-payouts.preview-seller-setting`: what a change for one seller would do (protected key); stores nothing. */
export class PreviewSellerSetting extends UseCase<
  SellerSettingChangeInput,
  SellerSettingPreview,
  SellerSettingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.preview-seller-setting',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerSettingChangeInput) {
    return previewSellerSetting(this.deps, context, PAYOUT_TERMS_SCOPE, input);
  }
}
