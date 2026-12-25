import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ProgramNotice } from '../../contracts/loyalty-notice.facade';
import { readPendingNotice, type ChangeNoticeDependencies } from '../change-notice-flow';
import type { LoyaltyFailure } from '../loyalty-failure';

/** `loyalty.read-change-notice`: the change that takes something away from buyers and waits to start, with what it takes away (marketing plan R20). Rule `system`: the notice mail of notifications. */
export class ReadChangeNotice extends UseCase<
  Record<string, never>,
  ProgramNotice | null,
  LoyaltyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.read-change-notice',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChangeNoticeDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<ProgramNotice | null, LoyaltyFailure>> {
    return readPendingNotice(this.deps, context);
  }
}
