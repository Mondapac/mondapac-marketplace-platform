import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { readDueFees, type ReadFeesSummary } from '../fee-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.read-fees`: reads the queued fees that are due from Stripe and stores them (net revenue
 * PR 1.3). Rule `system`: only the worker's job calls it.
 */
export class ReadFees extends UseCase<Record<string, never>, ReadFeesSummary, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.read-fees',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return readDueFees(this.deps, context);
  }
}
