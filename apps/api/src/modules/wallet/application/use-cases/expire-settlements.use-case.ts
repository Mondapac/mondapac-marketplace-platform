import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  expireSettlements,
  type SettleCreditDependencies,
  type SettleCreditFailure,
  type SettlementExpiryReport,
} from '../settle-credit-flow';

/**
 * `wallet.expire-settlements`: the worker's sweep. Pending settlements of a customer's credit past their
 * expiry become `expired` (audited); no money moves. Rule `system`.
 */
export class ExpireSettlements extends UseCase<
  Record<string, never>,
  SettlementExpiryReport,
  SettleCreditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.expire-settlements',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettleCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return expireSettlements(this.deps, context);
  }
}
