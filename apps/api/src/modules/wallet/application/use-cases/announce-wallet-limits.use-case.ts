import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { announceStartedLimits, type AnnounceDependencies } from '../wallet-limits-flow';

/** `wallet.announce-wallet-limits`: the worker tells the admins of each number whose wait ended. */
export class AnnounceWalletLimits extends UseCase<Record<string, never>, number, never> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.announce-wallet-limits',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AnnounceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return announceStartedLimits(this.deps, context);
  }
}
