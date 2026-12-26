import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_VIEW } from '../../contracts/permissions';
import {
  viewMarketCommission,
  type MarketCommissionDependencies,
  type MarketCommissionFailure,
  type MarketCommissionView,
} from '../market-commission-flow';

export type { MarketCommissionView };

/** `commission-payouts.view-market-commission`: the Market's commission values, their changes and limits (admin). */
export class ViewMarketCommission extends UseCase<
  Record<string, never>,
  MarketCommissionView,
  MarketCommissionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-market-commission',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketCommissionDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewMarketCommission(this.deps, context);
  }
}
