import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_VIEW } from '../../contracts/permissions';
import type { SettleCreditFailure } from '../settle-credit-flow';
import {
  listWaitingSettlements,
  type WaitingSettlements,
  type WaitingSettlementsDependencies,
} from '../waiting-settlements-flow';

export type { WaitingSettlements };

/**
 * `wallet.list-waiting-settlements`: the settlements of customers' credit that wait for a second admin, the oldest
 * first, with what the caller may do. A short queue: each customer has one at most, and it expires.
 */
export class ListWaitingSettlements extends UseCase<
  Record<string, never>,
  WaitingSettlements,
  SettleCreditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.list-waiting-settlements',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WaitingSettlementsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listWaitingSettlements(this.deps, context);
  }
}
