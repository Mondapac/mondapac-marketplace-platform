import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { MembersDependencies, MembersFailure } from '../members-dependencies';
import { setLiabilityAlert } from '../liability-flow';
import type { LiabilityAlert } from '../ports/corrections.repository';
export type { LiabilityAlert };

type Input = Parameters<typeof setLiabilityAlert>[2];

/** `loyalty.set-liability-alert`: from what amount owed the admins are warned. */
export class SetLiabilityAlert extends UseCase<Input, LiabilityAlert, MembersFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.set-liability-alert',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_PUBLISH.key] },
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
  ): Promise<Result<LiabilityAlert, MembersFailure>> {
    return setLiabilityAlert(this.deps, context, input);
  }
}
