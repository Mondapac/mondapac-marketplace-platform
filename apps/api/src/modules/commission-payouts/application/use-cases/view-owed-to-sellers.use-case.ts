import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import {
  OwedToSellersCounts,
  viewOwedToSellers,
  type OwedToSellersDependencies,
  type OwedToSellersFailure,
  type OwedToSellersView,
} from '../owed-to-sellers-flow';

export type { OwedToSellersView };

/**
 * `commission-payouts.view-owed-to-sellers` (accounting PR 2.1): the money the platform owes its
 * sellers now, in its parts, and what the next payout run needs. Totals only: no seller, payout or
 * order. The key of the Held money and Ledger pages, `commission-payouts.settlement.view`.
 */
export class ViewOwedToSellers extends UseCase<void, OwedToSellersView, OwedToSellersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-owed-to-sellers',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  readonly #counts = new OwedToSellersCounts();

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwedToSellersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewOwedToSellers(this.deps, this.#counts, context);
  }
}
