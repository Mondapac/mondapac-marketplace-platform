import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { backfillFees, type BackfillFeesFailure, type BackfillFeesSummary } from '../fee-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.backfill-fees`: queues the fees of past captured payments and disputes, then once a day
 * the ones an event missed (net revenue PR 1.3). Rule `system`: only the worker's job calls it.
 */
export class BackfillFees extends UseCase<
  Record<string, never>,
  BackfillFeesSummary,
  BackfillFeesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.backfill-fees',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return backfillFees(this.deps, context);
  }
}
