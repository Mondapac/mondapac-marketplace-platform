import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OwnCommissionPreview } from '../../contracts/commission-payouts.facade';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { ownCommissionsOn, type RatesFailure } from '../rate-flow';

/**
 * `commission-payouts.own-commission-on`: the commission the signed-in approved seller would pay on
 * each amount, with its tax, from its own rate (own resources: the seller is the session's, never a request
 * field). For `promotions`' payout preview and `pricing`'s "You receive (est.)"; not exposed over
 * HTTP itself (each caller has its own route and access rule).
 */
export class OwnCommissionOn extends UseCase<
  {
    readonly amounts: readonly bigint[];
    readonly taxInclusive: boolean;
    readonly taxRateBps: number;
    readonly offerId: Id<'Offer'> | null;
  },
  readonly OwnCommissionPreview[],
  RatesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.own-commission-on',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: {
      readonly amounts: readonly bigint[];
      readonly taxInclusive: boolean;
      readonly taxRateBps: number;
    },
  ) {
    return ownCommissionsOn(this.deps, context, input);
  }
}
