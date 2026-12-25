import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { RedemptionSwitch } from '../ports/redemption.repository';
import type { ProgramDependencies, ProgramFailure } from '../program-dependencies';
import { switchRedemption } from '../program-flow';

export type { RedemptionSwitch };

type Input = { readonly on?: unknown; readonly expectedVersion?: unknown };

/** `loyalty.switch-redemption`: the admins' stop of turning points into rewards. */
export class SwitchRedemption extends UseCase<Input, RedemptionSwitch, ProgramFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.switch-redemption',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProgramDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<RedemptionSwitch, ProgramFailure>> {
    return switchRedemption(this.deps, context, input);
  }
}
