import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { readGeneralRate, type RatesFailure } from '../rate-flow';

/**
 * `commission-payouts.view-general-commission-rate`: the Market's general rate in force now, for an
 * admin's screen in another module. That use case holds the permission; this one admits admins only
 * and is not exposed over HTTP.
 */
export class ViewGeneralCommissionRate extends UseCase<void, number, RatesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-general-commission-rate',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return readGeneralRate(this.deps, context);
  }
}
