import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_SETTLE } from '../../contracts/permissions';
import type { SettleCreditDependencies, SettleCreditFailure } from '../settle-credit-flow';
import { viewTakeBack, type TakeBackCreditSource, type TakeBackView } from '../take-back-flow';

export type { TakeBackCreditSource, TakeBackView };

type Input = TakeBackCreditSource;

/**
 * `wallet.view-take-back`: what is left of one credit, what was taken back, and how much the
 * calling admin takes back alone, for the Take back dialog. Works for a disabled customer too.
 */
export class ViewTakeBack extends UseCase<Input, TakeBackView, SettleCreditFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.view-take-back',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_SETTLE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettleCreditDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewTakeBack(this.deps, context, input);
  }
}
