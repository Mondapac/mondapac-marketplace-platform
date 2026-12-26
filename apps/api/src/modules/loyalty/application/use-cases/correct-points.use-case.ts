import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_MEMBER_VIEW, LOYALTY_POINTS_CORRECT } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import {
  correctMemberPoints,
  type CorrectionInput,
  type CorrectionOutcome,
} from '../correction-flow';
export type { CorrectionOutcome };

type Input = CorrectionInput;

/**
 * `loyalty.correct-points`: gives a buyer points or takes them by hand, with a fresh two-step code. Over
 * a limit it becomes a request a second admin approves.
 */
export class CorrectPoints extends UseCase<Input, CorrectionOutcome, MembersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.correct-points',
    rule: { kind: 'permissions', allOf: [LOYALTY_MEMBER_VIEW.key, LOYALTY_POINTS_CORRECT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<CorrectionOutcome, MembersFailure>> {
    return correctMemberPoints(this.deps, context, input);
  }
}
