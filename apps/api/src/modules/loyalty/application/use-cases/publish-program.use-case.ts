import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { ProgramVersion } from '../../domain/program-terms';
import type { ProgramDependencies, ProgramFailure } from '../program-dependencies';
import { publishProgram } from '../program-flow';

export type { ProgramVersion };

type Input = Parameters<typeof publishProgram>[2];

/** `loyalty.publish-program`: the next version of the points program, with a fresh two-step code. */
export class PublishProgram extends UseCase<Input, ProgramVersion, ProgramFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.publish-program',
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
  ): Promise<Result<ProgramVersion, ProgramFailure>> {
    return publishProgram(this.deps, context, input);
  }
}
