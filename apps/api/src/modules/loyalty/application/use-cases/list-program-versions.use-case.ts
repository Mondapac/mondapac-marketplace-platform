import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LOYALTY_PROGRAM_VIEW } from '../../contracts/permissions';
import type { ProgramDependencies, ProgramFailure } from '../program-dependencies';
import { listProgramVersions, type ProgramVersions } from '../program-flow';

export type { ProgramVersions };

type Input = { readonly before?: unknown };

/** `loyalty.list-program-versions`: every published version, a page at a time. */
export class ListProgramVersions extends UseCase<Input, ProgramVersions, ProgramFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'loyalty.list-program-versions',
    rule: { kind: 'permissions', allOf: [LOYALTY_PROGRAM_VIEW.key] },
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
  ): Promise<Result<ProgramVersions, ProgramFailure>> {
    return listProgramVersions(this.deps, context, input);
  }
}
