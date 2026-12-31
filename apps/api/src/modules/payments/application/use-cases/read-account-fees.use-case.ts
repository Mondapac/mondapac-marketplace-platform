import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  readAccountFees,
  type AccountFeeDependencies,
  type ReadAccountFeesSummary,
} from '../account-fee-flow';

/**
 * `payments.read-account-fees`: stores Stripe's own bills on the platform account that belong to no
 * payment and no dispute. Rule `system`: only the worker's job calls it.
 */
export class ReadAccountFees extends UseCase<
  Record<string, never>,
  ReadAccountFeesSummary,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.read-account-fees',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AccountFeeDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return readAccountFees(this.deps, context);
  }
}
