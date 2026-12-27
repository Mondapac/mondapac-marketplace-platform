import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewLimitHistory,
  type LimitFailure,
  type LimitHistoryRow,
} from '../../../../platform/dated-limits';
import { WALLET_SETTINGS_VIEW } from '../../contracts/permissions';
import type { WalletLimitSetting } from '../../domain/wallet-limits';
import type { WalletLimitDependencies } from '../wallet-limits-flow';

/** `wallet.view-wallet-limit-history`: an admin reads the latest changes of the wallet's numbers. */
export class ViewWalletLimitHistory extends UseCase<
  Record<string, never>,
  readonly LimitHistoryRow<WalletLimitSetting>[],
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.view-wallet-limit-history',
    rule: { kind: 'permissions', allOf: [WALLET_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimitHistory(this.deps, context);
  }
}
