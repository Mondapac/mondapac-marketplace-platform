import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE } from '../../contracts/permissions';
import {
  previewMarketCommission,
  type MarketCommissionDependencies,
  type MarketCommissionFailure,
  type MarketCommissionPreview,
  type MarketCommissionChangeInput,
} from '../market-commission-flow';

export type { MarketCommissionPreview };

/** `commission-payouts.preview-market-commission`: what a change would do; stores nothing (protected key). */
export class PreviewMarketCommission extends UseCase<
  MarketCommissionChangeInput,
  MarketCommissionPreview,
  MarketCommissionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.preview-market-commission',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketCommissionDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: MarketCommissionChangeInput) {
    return previewMarketCommission(this.deps, context, input);
  }
}
