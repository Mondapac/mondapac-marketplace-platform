import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  approveLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { WALLET_LIMITS_MANAGE } from '../../contracts/permissions';
import type { WalletLimitSetting } from '../../domain/wallet-limits';
import type { WalletLimitDependencies } from '../wallet-limits-flow';

interface ApproveInput {
  readonly id: unknown;
}

/** `wallet.approve-wallet-limit`: a second admin approves a change that needs one, with a two-step code. */
export class ApproveWalletLimit extends UseCase<
  ApproveInput,
  LimitVersion<WalletLimitSetting>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.approve-wallet-limit',
    rule: { kind: 'permissions', allOf: [WALLET_LIMITS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ApproveInput) {
    return approveLimit(this.deps, context, input);
  }
}
