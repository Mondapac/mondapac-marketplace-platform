import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewLimits, type LimitFailure, type LimitsView } from '../../../../platform/dated-limits';
import { WALLET_SETTINGS_VIEW } from '../../contracts/permissions';
import type { WalletLimitSetting } from '../../domain/wallet-limits';
import type { WalletLimitDependencies } from '../wallet-limits-flow';

/** `wallet.view-wallet-limits`: an admin reads the wallet's numbers, what is in force and what waits. */
export class ViewWalletLimits extends UseCase<
  Record<string, never>,
  LimitsView<WalletLimitSetting>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.view-wallet-limits',
    rule: { kind: 'permissions', allOf: [WALLET_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimits(this.deps, context);
  }
}
