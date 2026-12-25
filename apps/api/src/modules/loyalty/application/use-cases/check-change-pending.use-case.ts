import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isChangePending, type ChangeNoticeDependencies } from '../change-notice-flow';
import type { LoyaltyFailure } from '../loyalty-failure';

/** `loyalty.check-change-pending`: whether a version still waits to start, asked before each notice mail, so that a cancelled change is announced to nobody else. Rule `system`. */
export class CheckChangePending extends UseCase<
  { readonly version: number },
  boolean,
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.check-change-pending',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChangeNoticeDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { version }: { readonly version: number },
  ): Promise<Result<boolean, LoyaltyFailure>> {
    return isChangePending(this.deps, context, version);
  }
}
