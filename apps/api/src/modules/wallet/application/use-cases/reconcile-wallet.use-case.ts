import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { reconcile, type ReconcileReport } from '../reconcile-flow';
import type { WalletDependencies } from '../wallet-dependencies';

/** `wallet.reconcile`: the worker's daily check of the Market's wallet books. Rule `system`. */
export class ReconcileWallet extends UseCase<Record<string, never>, ReconcileReport, never> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.reconcile-wallet',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: WalletDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return reconcile(this.deps, context);
  }
}
