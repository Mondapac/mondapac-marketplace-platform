import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_RATE_EDIT } from '../../contracts/permissions';
import { SELLER_RATE_SETTING } from '../../domain/seller-setting';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import {
  scheduleSellerSetting,
  type SellerSettingFailure,
  type SellerSettingScheduleInput,
  type SellerSettingRef,
} from '../seller-setting-flow';
import { COMMISSION_RATE_SCOPE } from '../seller-setting-scope';

/** `commission-payouts.schedule-seller-rate`: an admin schedules one seller's own rate, or its end (protected key, bound code). */
export class ScheduleSellerRate extends UseCase<
  SellerSettingScheduleInput,
  SellerSettingRef,
  SellerSettingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.schedule-seller-rate',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_RATE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerSettingScheduleInput) {
    return scheduleSellerSetting(this.deps, context, COMMISSION_RATE_SCOPE, {
      ...input,
      setting: SELLER_RATE_SETTING,
    });
  }
}
