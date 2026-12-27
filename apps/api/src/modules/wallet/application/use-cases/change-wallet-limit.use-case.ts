import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  changeLimit,
  type ChangeLimitInput,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { WALLET_LIMITS_MANAGE } from '../../contracts/permissions';
import type { WalletLimitSetting } from '../../domain/wallet-limits';
import type { WalletLimitDependencies } from '../wallet-limits-flow';

/** `wallet.change-wallet-limit`: an admin asks for another number: protected key, reason and two-step code. */
export class ChangeWalletLimit extends UseCase<
  ChangeLimitInput,
  LimitVersion<WalletLimitSetting>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.change-wallet-limit',
    rule: { kind: 'permissions', allOf: [WALLET_LIMITS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ChangeLimitInput) {
    return changeLimit(this.deps, context, input);
  }
}
