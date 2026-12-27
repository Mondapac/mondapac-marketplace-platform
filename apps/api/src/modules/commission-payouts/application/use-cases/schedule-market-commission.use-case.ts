import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE } from '../../contracts/permissions';
import {
  scheduleMarketCommission,
  type MarketCommissionDependencies,
  type MarketCommissionFailure,
  type MarketCommissionRef,
  type MarketCommissionScheduleInput,
} from '../market-commission-flow';

/** `commission-payouts.schedule-market-commission`: an admin schedules a change (protected key, bound code). */
export class ScheduleMarketCommission extends UseCase<
  MarketCommissionScheduleInput,
  MarketCommissionRef,
  MarketCommissionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.schedule-market-commission',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketCommissionDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MarketCommissionScheduleInput) {
    return scheduleMarketCommission(this.deps, context, input);
  }
}
