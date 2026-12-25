import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { ProgramName } from '../ports/program.repository';
import type { ProgramDependencies, ProgramFailure } from '../program-dependencies';
import { renameProgram } from '../program-flow';

export type { ProgramName };

type Input = { readonly name?: unknown; readonly expectedVersion?: unknown };

/** `loyalty.rename-program`: the name buyers see for the points. */
export class RenameProgram extends UseCase<Input, ProgramName, ProgramFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.rename-program',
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
  ): Promise<Result<ProgramName, ProgramFailure>> {
    return renameProgram(this.deps, context, input);
  }
}
