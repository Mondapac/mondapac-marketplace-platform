import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE } from '../../contracts/permissions';
import {
  cancelMarketCommission,
  type MarketCommissionDependencies,
  type MarketCommissionFailure,
  type MarketCommissionRef,
  type MarketCommissionCancelInput,
} from '../market-commission-flow';

/** `commission-payouts.cancel-market-commission`: an admin cancels a waiting change (protected key, bound code). */
export class CancelMarketCommission extends UseCase<
  MarketCommissionCancelInput,
  MarketCommissionRef,
  MarketCommissionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.cancel-market-commission',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketCommissionDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MarketCommissionCancelInput) {
    return cancelMarketCommission(this.deps, context, input);
  }
}
