import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  cancelLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { WALLET_LIMITS_MANAGE } from '../../contracts/permissions';
import type { WalletLimitSetting } from '../../domain/wallet-limits';
import type { WalletLimitDependencies } from '../wallet-limits-flow';

interface CancelInput {
  readonly id: unknown;
  readonly reason: unknown;
}

/** `wallet.cancel-wallet-limit`: an admin cancels a change before its start, with a reason and a two-step code. */
export class CancelWalletLimit extends UseCase<
  CancelInput,
  LimitVersion<WalletLimitSetting>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.cancel-wallet-limit',
    rule: { kind: 'permissions', allOf: [WALLET_LIMITS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: CancelInput) {
    return cancelLimit(this.deps, context, input);
  }
}
