import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerPointsEntry } from '../../contracts/commission-payouts.facade';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import type { LedgerFailure } from '../ledger-flow';
import { recordSellerPoints } from '../seller-points-flow';

/**
 * `commission-payouts.record-seller-points`: what a seller pays for the extra points it gave, or gets
 * back of it (ADR-0078). Rule `system`: only loyalty calls it, through the facade.
 */
export class RecordSellerPoints extends UseCase<
  SellerPointsEntry,
  'recorded' | 'already-recorded',
  LedgerFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.record-seller-points',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SellerPointsEntry) {
    return recordSellerPoints(this.deps, context, input);
  }
}
