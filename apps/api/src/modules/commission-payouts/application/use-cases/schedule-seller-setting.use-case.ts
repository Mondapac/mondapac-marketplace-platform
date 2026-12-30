import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT } from '../../contracts/permissions';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import {
  scheduleSellerSetting,
  type SellerSettingFailure,
  type SellerSettingScheduleInput,
  type SellerSettingRef,
} from '../seller-setting-flow';
import { PAYOUT_TERMS_SCOPE } from '../seller-setting-scope';

export type { SellerSettingRef };

/** `commission-payouts.schedule-seller-setting`: an admin schedules a change for one seller (protected key, bound code). */
export class ScheduleSellerSetting extends UseCase<
  SellerSettingScheduleInput,
  SellerSettingRef,
  SellerSettingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.schedule-seller-setting',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerSettingScheduleInput) {
    return scheduleSellerSetting(this.deps, context, PAYOUT_TERMS_SCOPE, input);
  }
}
