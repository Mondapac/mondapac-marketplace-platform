import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { ProgramVersion } from '../../domain/program-terms';
import type { ProgramDependencies, ProgramFailure } from '../program-dependencies';
import { cancelProgramChange } from '../program-flow';

export type { ProgramVersion };

type Input = { readonly version?: unknown };

/** `loyalty.cancel-program-change`: takes back the version that waits to start, with a fresh two-step code. */
export class CancelProgramChange extends UseCase<Input, ProgramVersion, ProgramFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.cancel-program-change',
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
    return cancelProgramChange(this.deps, context, input);
  }
}
