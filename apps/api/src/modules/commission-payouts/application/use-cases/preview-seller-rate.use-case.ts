import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_RATE_EDIT } from '../../contracts/permissions';
import { SELLER_RATE_SETTING } from '../../domain/seller-setting';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import {
  previewSellerSetting,
  type SellerSettingFailure,
  type SellerSettingChangeInput,
  type SellerSettingPreview,
} from '../seller-setting-flow';
import { COMMISSION_RATE_SCOPE } from '../seller-setting-scope';

/** `commission-payouts.preview-seller-rate`: what another rate for one seller would do (protected key); stores nothing. */
export class PreviewSellerRate extends UseCase<
  SellerSettingChangeInput,
  SellerSettingPreview,
  SellerSettingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.preview-seller-rate',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_RATE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerSettingChangeInput) {
    return previewSellerSetting(this.deps, context, COMMISSION_RATE_SCOPE, {
      ...input,
      setting: SELLER_RATE_SETTING,
    });
  }
}
